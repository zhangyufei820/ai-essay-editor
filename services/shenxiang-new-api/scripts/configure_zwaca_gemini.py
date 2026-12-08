#!/usr/bin/env python3
"""Stage verified ZWACA routes, then publish after the New API canary succeeds."""

from __future__ import annotations

import argparse
import fcntl
import json
import re
import sys
from decimal import Decimal

import sync_app_model_permissions as sync
from zwaca_gemini import BASE_URL, CHANNEL_BY_MODEL, PUBLIC_GROUPS, retail_prices

OPTIONS = ("ModelRatio", "CompletionRatio", "CacheRatio", "CreateCacheRatio",
           "billing_setting.billing_mode", "billing_setting.billing_expr")
ENDPOINTS = '{"openai":"/v1/chat/completions","openai-response":"/v1/responses"}'


def pricing_statements(model: str, rate: Decimal) -> list[str]:
    input_price, output_price, write_price, read_price = retail_prices(model)
    terms = " + ".join(
        f"{term} * {sync.decimal_to_expr_literal(value / rate)}"
        for term, value in zip(("p", "c", "cr", "cc", "cc1h"),
                              (input_price, output_price, read_price, write_price, write_price))
    )
    values = (
        sync.decimal_to_float(input_price / (2 * rate)),
        sync.decimal_to_float(output_price / input_price),
        sync.decimal_to_float(read_price / input_price),
        sync.decimal_to_float(write_price / input_price),
        "tiered_expr",
        f'tier("base", {terms})',
    )
    q = sync.sql_quote
    path = q("$." + json.dumps(model))
    current = "IF(COALESCE(`value`, '') = '', '{}', `value`)"
    statements = [
        f"INSERT INTO options (`key`, `value`) VALUES ({q(option)}, {q(json.dumps({model: value}))}) "
        f"ON DUPLICATE KEY UPDATE `value`=JSON_SET({current}, {path}, "
        f"{q(value) if isinstance(value, str) else value});"
        for option, value in zip(OPTIONS, values)
    ]
    statements.append(f"UPDATE options SET `value`=JSON_REMOVE({current}, {path}) WHERE `key`='ModelPrice';")
    return statements


def stage_statements(model: str, key: str, rate: Decimal) -> list[str]:
    q = sync.sql_quote
    tag = q(CHANNEL_BY_MODEL[model])
    name = q(model)
    headline = q(model.replace("gemini", "Gemini", 1))
    # Staged channels are reachable by the existing admin-specific-channel
    # mechanism only. Public abilities are created in the publish transaction.
    return [
        *pricing_statements(model, rate),
        "INSERT INTO channels (type,`key`,status,name,weight,created_time,base_url,models,`group`,"
        "priority,auto_ban,tag,remark,channel_info) "
        f"SELECT 1,{q(key)},1,{headline},100,UNIX_TIMESTAMP(),{q(BASE_URL)},{name},'internal',"
        f"50,1,{tag},'Gemini 文本','{{}}' WHERE NOT EXISTS (SELECT 1 FROM channels WHERE tag={tag});",
        f"UPDATE channels SET `key`={q(key)} WHERE tag={tag} AND `group`='internal';",
    ]


def publish_statements(model: str) -> list[str]:
    q = sync.sql_quote
    tag = q(CHANNEL_BY_MODEL[model])
    name = q(model)
    groups = q(",".join(PUBLIC_GROUPS))
    desc = q("Gemini 文本模型，按人民币每百万 Token 计费。")
    return [
        f"SET @model := {name} COLLATE utf8mb4_unicode_ci;",
        "SET @model_id := (SELECT MIN(id) FROM models WHERE model_name=@model AND deleted_at IS NULL);",
        "INSERT INTO models (model_name,description,icon,tags,vendor_id,endpoints,status,sync_official,"
        f"created_time,updated_time,name_rule) SELECT @model,{desc},'Gemini.Color','text,gemini,codex',"
        f"6,{q(ENDPOINTS)},1,0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),0 WHERE @model_id IS NULL;",
        "SET @model_id := COALESCE(@model_id,LAST_INSERT_ID());",
        f"UPDATE models SET description={desc},icon='Gemini.Color',tags='text,gemini,codex',vendor_id=6,"
        f"endpoints={q(ENDPOINTS)},status=1,sync_official=0,updated_time=UNIX_TIMESTAMP() WHERE id=@model_id;",
        f"UPDATE channels SET `group`={groups} WHERE tag={tag} AND status=1;",
        *(
            "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
            f"SELECT {q(group)},{name},id,1,priority,weight,tag FROM channels "
            f"WHERE tag={tag} AND status=1 AND `group`={groups} "
            "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);"
            for group in PUBLIC_GROUPS
        ),
    ]


def withdraw_statements(model: str) -> list[str]:
    name = sync.sql_quote(model)
    tag = sync.sql_quote(CHANNEL_BY_MODEL[model])
    return [
        f"UPDATE abilities a JOIN channels c ON c.id=a.channel_id SET a.enabled=0 WHERE c.tag={tag};",
        f"UPDATE channels SET `group`='internal' WHERE tag={tag};",
        f"UPDATE models SET status=0,updated_time=UNIX_TIMESTAMP() WHERE model_name={name} AND deleted_at IS NULL;",
    ]


def verify_isolation(models: list[str], action: str) -> None:
    for model in models:
        q = sync.sql_quote
        tag = q(CHANNEL_BY_MODEL[model])
        rows = sync.mysql(
            "SELECT id,status,type,base_url,models,`group`,tag FROM channels "
            f"WHERE tag={tag} OR FIND_IN_SET({q(model)},models)>0"
        )
        if not rows and action == "stage":
            continue
        if len(rows) != 1 or rows[0][2:5] != ["1", BASE_URL, model] or rows[0][6] != CHANNEL_BY_MODEL[model]:
            raise RuntimeError(f"ambiguous route for {model}")
        if action == "publish" and rows[0][1] != "1":
            raise RuntimeError(f"inactive route for {model}")
        group = rows[0][5]
        if group not in {"internal", ",".join(PUBLIC_GROUPS)}:
            raise RuntimeError(f"unexpected route groups for {model}")
        if action == "stage" and group != "internal":
            raise RuntimeError(f"{model} is already published")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("stage", "publish", "withdraw"))
    parser.add_argument("models", nargs="+", choices=tuple(CHANNEL_BY_MODEL))
    args = parser.parse_args()
    models = list(dict.fromkeys(args.models))
    key = ""
    if args.action == "stage":
        key = sys.stdin.readline(200).strip()
        if not re.fullmatch(r"sk-[a-zA-Z0-9_-]{20,160}", key):
            parser.error("provide the upstream credential on standard input")
    with open("/tmp/shenxiang-new-api-model-sync.lock", "a", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        verify_isolation(models, args.action)
        rate = sync.usd_exchange_rate() if args.action == "stage" else None
        statements = ["START TRANSACTION;"]
        for model in models:
            if rate is not None:
                statements.extend(stage_statements(model, key, rate))
            elif args.action == "publish":
                statements.extend(publish_statements(model))
            else:
                statements.extend(withdraw_statements(model))
        sync.mysql_exec("\n".join([*statements, "COMMIT;"]))
    print(args.action, ",".join(models))


if __name__ == "__main__":
    main()
