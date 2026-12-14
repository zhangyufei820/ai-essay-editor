#!/usr/bin/env python3
"""Stage the six image routes privately, then publish after four wallet receipts."""

import argparse
import fcntl
import getpass
import hashlib
import hmac
import json
import re
import subprocess
import sys
from decimal import Decimal, ROUND_HALF_UP

import quna_image as catalog
import sync_app_model_permissions as permissions


q = catalog.sql
TAG_SET = catalog.sql_list(catalog.CHANNEL_TAGS)
LOCK = "/tmp/shenxiang-new-api-model-sync.lock"
ADMIN = permissions.ADMIN_SYSTEM_TOKEN_USER_ID
TOKEN = permissions.TOKEN_PROFILES["image"][0]
REQUIRED_RECEIPTS = {
    f"{version}-{mode}": (model, path)
    for version, model in zip(("25", "26"), catalog.MODELS)
    for mode, path in (("generate", "/v1/images/generations"), ("edit", "/v1/images/edits"))
}


def isolated_sql(*, staged: bool) -> str:
    foreign_models = " OR ".join(
        f"FIND_IN_SET({q(model)},REPLACE(COALESCE(c.models,''),' ',''))>0"
        for model in sorted(catalog.MANAGED_NAMES)
    )
    checks = [
        f"NOT EXISTS (SELECT 1 FROM channels c WHERE COALESCE(c.tag,'') NOT IN ({TAG_SET}) AND ({foreign_models}))",
    ]
    if staged:
        names = catalog.sql_list(catalog.MANAGED_NAMES)
        checks.extend((
            f"NOT EXISTS (SELECT 1 FROM models WHERE deleted_at IS NULL AND status=1 AND model_name IN ({names}))",
            "NOT EXISTS (SELECT 1 FROM abilities a LEFT JOIN channels c ON c.id=a.channel_id "
            f"WHERE a.enabled=1 AND (a.model IN ({names}) OR a.tag IN ({TAG_SET}) OR c.tag IN ({TAG_SET})))",
        ))
    return " AND ".join(checks)


def price_statements(condition: str) -> list[str]:
    price = permissions.decimal_to_expr_literal(catalog.PRICE_CNY / permissions.usd_exchange_rate())
    return catalog.price_statements(price, condition=condition)


def status() -> dict:
    ids, current = permissions.quna_image_channel_state()
    return {"state": current, "channel_ids": ids}


def stage(key: str) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9._~+=/-]{20,256}", key):
        raise ValueError("invalid credential format")
    current = status()
    if current["state"] == "staged":
        rows = permissions.mysql(f"SELECT DISTINCT LOWER(SHA2(`key`,256)) FROM channels WHERE tag IN ({TAG_SET})")
        if len(rows) != 1 or not hmac.compare_digest(rows[0][0], hashlib.sha256(key.encode()).hexdigest()):
            raise ValueError("staged channels use another credential")
    elif current["state"] == "absent":
        statements = [
            "START TRANSACTION;",
            f"SET @allow_stage := NOT EXISTS (SELECT 1 FROM channels WHERE tag IN ({TAG_SET})) "
            f"AND {isolated_sql(staged=True)};",
            *price_statements("@allow_stage"),
        ]
        for index, route in enumerate(catalog.ROUTES, start=1):
            mapping = json.dumps({route.model: route.upstream}, ensure_ascii=False, separators=(",", ":"))
            statements.append(
                "INSERT INTO channels (type,`key`,status,name,weight,created_time,test_time,response_time,"
                "base_url,models,`group`,model_mapping,priority,auto_ban,tag,remark,channel_info) "
                f"SELECT {catalog.CHANNEL_TYPE},{q(key)},1,{q(f'GPT Image Special {index}')},100,UNIX_TIMESTAMP(),0,0,"
                f"{q(catalog.BASE_URL)},'','internal',{q(mapping)},{route.priority},0,{q(route.tag)},"
                "'管理员验证后上架','{}' WHERE @allow_stage;"
            )
        permissions.mysql_exec("\n".join([*statements, "COMMIT;"]))
        current = status()
    if current["state"] != "staged" or permissions.mysql("SELECT " + isolated_sql(staged=True)) != [["1"]]:
        raise ValueError("could not verify all six isolated channels")
    permissions.ensure_admin_staged_token_models("image", list(catalog.MODELS))
    return current


def parse_receipts(items: list[str]) -> dict[str, int]:
    receipts = {}
    for item in items:
        name, _, raw_id = item.partition("=")
        if name not in REQUIRED_RECEIPTS or name in receipts or not re.fullmatch(r"[1-9][0-9]{0,18}", raw_id):
            raise ValueError("invalid receipt")
        receipts[name] = int(raw_id)
    if receipts.keys() != REQUIRED_RECEIPTS.keys() or len(set(receipts.values())) != len(REQUIRED_RECEIPTS):
        raise ValueError("four different receipts are required")
    return receipts


def check_receipts(ids: dict[str, int], receipts: dict[str, int]) -> None:
    unit = Decimal(permissions.option_value("QuotaPerUnit") or "500000")
    expected = int((catalog.PRICE_CNY * unit / permissions.usd_exchange_rate()).quantize(Decimal("1"), ROUND_HALF_UP))
    if expected <= 0:
        raise ValueError("invalid quota conversion")
    for name, (model, path) in REQUIRED_RECEIPTS.items():
        channel_ids = ",".join(str(ids[route.tag]) for route in catalog.ROUTES if route.model == model)
        rows = permissions.mysql_raw(
            "SELECT l.quota,l.other FROM logs l JOIN channels c ON c.id=l.channel_id "
            "JOIN tokens t ON t.id=l.token_id "
            f"WHERE l.id={receipts[name]} AND l.channel_id IN ({channel_ids}) AND l.model_name=BINARY {q(model)} "
            f"AND l.user_id={ADMIN} AND l.type=2 AND t.user_id={ADMIN} AND t.name=BINARY {q(TOKEN)} "
            "AND t.status=1 AND t.deleted_at IS NULL AND t.model_limits_enabled=1 "
            f"AND FIND_IN_SET({q(model)},t.model_limits)>0 AND l.created_at>=c.created_time"
        )
        if len(rows) != 1:
            raise ValueError("missing admin receipt")
        quota, metadata = rows[0]
        audit = json.loads(metadata, parse_float=Decimal)
        checks = {
            "request_path": path, "billing_source": "wallet", "group_ratio": 1,
            "image_price_version": catalog.PRICE_VERSION, "image_output_count": 1,
            "image_total_cny": catalog.PRICE_CNY, "charged_quota": expected,
        }
        if not isinstance(audit, dict) or any(audit.get(key) != value for key, value in checks.items()):
            raise ValueError("unexpected billing metadata")
        if audit.get("billing_settlement") not in (None, "image_delivery_settled") or int(quota) != expected:
            raise ValueError("unsettled wallet receipt")
        dimensions = (audit.get("image_width"), audit.get("image_height"))
        if dimensions not in ((1024, 1024), (2048, 1152), (3840, 2160)):
            raise ValueError("unverified image size")


def publish(items: list[str]) -> dict:
    receipts = parse_receipts(items)
    ids, current = permissions.quna_image_channel_state()
    if current not in {"staged", "published"}:
        raise ValueError("six isolated channels must be staged before publishing")
    check_receipts(ids, receipts)
    staged = current == "staged"
    routes = " OR ".join(
        f"(c.id={ids[route.tag]} AND {catalog.channel_sql('c', route, staged=staged)})" for route in catalog.ROUTES
    )
    statements = [
        "START TRANSACTION;",
        f"SET @allow_publish := {isolated_sql(staged=staged)} AND "
        f"(SELECT COUNT(*) FROM channels c WHERE {routes})={len(catalog.ROUTES)};",
        *price_statements("@allow_publish"),
    ]
    groups = " UNION ALL ".join(f"SELECT {q(group)} AS group_name" for group in catalog.PUBLIC_GROUPS)
    for route in catalog.ROUTES:
        if staged:
            statements.append(
                f"UPDATE channels AS c SET models={q(route.model)},`group`={q(','.join(catalog.PUBLIC_GROUPS))},"
                f"remark='特价图像' WHERE @allow_publish AND c.id={ids[route.tag]} "
                f"AND {catalog.channel_sql('c', route, staged=True, unique=False)};"
            )
        statements.append(
            "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
            f"SELECT g.group_name,{q(route.model)},c.id,1,c.priority,c.weight,c.tag FROM channels c "
            f"CROSS JOIN ({groups}) AS g WHERE @allow_publish AND {catalog.channel_sql('c', route)} "
            "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);"
        )
    expected_count = len(catalog.ROUTES) * len(catalog.PUBLIC_GROUPS)
    ability_count = (
        "SELECT COUNT(*) FROM abilities a JOIN channels c ON c.id=a.channel_id "
        f"WHERE a.enabled=1 AND {catalog.ability_sql('a', 'c')}"
    )
    statements.append(f"SET @publish_models := @allow_publish AND ({ability_count})={expected_count};")
    for model in catalog.MODELS:
        description = q(catalog.description(model))
        statements.extend((
            "INSERT INTO models (model_name,description,icon,tags,endpoints,status,sync_official,"
            "created_time,updated_time,name_rule) "
            f"SELECT {q(model)},{description},'OpenAI',{q(catalog.MODEL_TAGS)},"
            f"{q(catalog.ENDPOINTS)},1,0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),0 WHERE @publish_models "
            f"AND NOT EXISTS (SELECT 1 FROM models WHERE deleted_at IS NULL AND model_name={q(model)});",
            f"UPDATE models SET description={description},icon='OpenAI',tags={q(catalog.MODEL_TAGS)},"
            f"endpoints={q(catalog.ENDPOINTS)},status=1,sync_official=0,updated_time=UNIX_TIMESTAMP(),name_rule=0 "
            f"WHERE @publish_models AND deleted_at IS NULL AND model_name={q(model)};",
        ))
    statements.extend(catalog.drift_statements())
    updates, keys = permissions.quna_image_token_updates(publish=True)
    statements.extend([*updates, "COMMIT;"])
    deleted = permissions.commit_token_updates(statements, keys)
    result = status()
    if result["state"] != "published" or permissions.mysql(ability_count) != [[str(expected_count)]]:
        raise ValueError("published abilities could not be verified")
    result.update(abilities=expected_count, token_caches_deleted=deleted)
    return result


def withdraw() -> dict:
    if status()["state"] not in {"published", "staged"}:
        raise ValueError("unrecognized route configuration")
    updates, keys = permissions.quna_image_token_updates(publish=False)
    statements = [
        "START TRANSACTION;",
        f"UPDATE channels SET models='',`group`='internal',remark='管理员验证后上架' WHERE tag IN ({TAG_SET});",
        *catalog.drift_statements(),
        *updates,
        "COMMIT;",
    ]
    permissions.commit_token_updates(statements, keys)
    result = status()
    if result["state"] != "staged":
        raise ValueError("cannot verify withdrawal")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--stage", action="store_true", help="read a credential from stdin and stage six routes")
    actions.add_argument("--publish", action="store_true", help="publish both verified image aliases")
    actions.add_argument("--withdraw", action="store_true", help="restore private staging and remove public access")
    actions.add_argument("--status", action="store_true")
    parser.add_argument("--apply", action="store_true", help="confirm withdrawal")
    parser.add_argument("--receipt", action="append", default=[], metavar="CAPABILITY=LOG_ID",
                        help=", ".join(REQUIRED_RECEIPTS))
    args = parser.parse_args()
    if args.withdraw and not args.apply:
        parser.error("withdrawal requires --apply")
    if bool(args.receipt) != args.publish:
        parser.error("use --publish with the four --receipt entries")
    try:
        with open(LOCK, "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.stage or args.publish or args.withdraw:
                permissions.retry_pending_token_cache_deletes()
            if args.stage:
                key = getpass.getpass("上游令牌：") if sys.stdin.isatty() else sys.stdin.readline(512).strip()
                result = stage(key)
            elif args.publish:
                result = publish(args.receipt)
            elif args.withdraw:
                result = withdraw()
            else:
                result = status()
        print(json.dumps(result))
        return 0
    except (OSError, KeyError, subprocess.SubprocessError, ValueError, RuntimeError, ArithmeticError):
        # A driver exception may contain the staged credential or SQL input.
        print("特价图像渠道配置校验失败，请核对渠道状态、管理员验收流水和钱包扣费。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
