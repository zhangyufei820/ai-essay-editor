#!/usr/bin/env python3
"""Publish verified Claude routes from existing supplier credentials."""

from __future__ import annotations

import argparse
import fcntl
import json
import subprocess
import sys
from pathlib import Path

import sync_app_model_permissions as sync


MODEL_SYNC_LOCK = Path("/tmp/shenxiang-new-api-model-sync.lock")
SOURCE_FINGERPRINT_SQL = "SHA2(CONCAT(base_url, 0x00, `key`), 256)"
SOURCE_SHAPE_SQL = (
    "REGEXP_LIKE(base_url, '^https://[^/?#@[:space:]]+(/[^?#[:space:]]*)?$', 'c') "
    "AND REGEXP_LIKE(`key`, '^[[:graph:]]{16,}$', 'c') "
    "AND LEFT(`key`, 1) NOT IN ('[', '{')"
)
# The Chat and Claude Messages adaptors both need a base URL before /v1.
ROUTE_BASE_URL_SUFFIX = r"/v1/*$|/+$"


def selected_routes(models: list[str]) -> tuple[str, ...]:
    selected = set(models) if models else set(sync.CLAUDE_COMPLETION_PRICES)
    return tuple(
        tag for tag, (_, model, _) in sync.CLAUDE_COMPLETION_CHANNELS.items()
        if model in selected
    )


def inspect_routes(tags: tuple[str, ...]) -> dict[str, str]:
    states = {}
    for tag in tags:
        rows = sync.mysql(
            "SELECT c.status, IF((" + sync.claude_completion_route_conditions(tag) + "), 1, 0), "
            "EXISTS(SELECT 1 FROM abilities AS a WHERE a.channel_id = c.id "
            f"AND a.model = {sync.sql_quote(next(iter(sync.CLAUDE_COMPLETION_CHANNEL_MODELS[tag])))} "
            f"AND a.`group` = {sync.sql_quote(sync.CLAUDE_COMPLETION_GROUP)} "
            f"AND a.tag = {sync.sql_quote(tag)} AND a.enabled = 1) "
            f"FROM channels AS c WHERE c.tag = {sync.sql_quote(tag)}"
        )
        if not rows:
            states[tag] = "pending"
            continue
        if len(rows) != 1 or rows[0][1] != "1":
            raise RuntimeError("a dedicated Claude channel is duplicated or differs from the verified route")
        states[tag] = "enabled" if rows[0][0] == "1" and rows[0][2] == "1" else "disabled"
    return states


def source_identities(tags: tuple[str, ...]) -> dict[str, tuple[int, str]]:
    sources = dict.fromkeys(sync.CLAUDE_COMPLETION_CHANNELS[tag][0] for tag in tags)
    result = {}
    for source in sources:
        rows = sync.mysql(
            f"SELECT id, IF({SOURCE_SHAPE_SQL}, {SOURCE_FINGERPRINT_SQL}, '') "
            f"FROM channels WHERE tag = {sync.sql_quote(source)}"
        )
        if len(rows) != 1 or len(rows[0][1]) != 64:
            raise RuntimeError("an existing Claude source is missing, duplicated, or invalid")
        result[source] = (int(rows[0][0]), rows[0][1])
    return result


def pricing_transaction_start() -> list[str]:
    return [
        "CREATE TEMPORARY TABLE claude_activation_guard (failure TINYINT PRIMARY KEY);",
        "INSERT INTO claude_activation_guard VALUES (1);",
        "START TRANSACTION;",
        "SET @now := UNIX_TIMESTAMP();",
        "SELECT `value` INTO @claude_group_ratio FROM options WHERE `key` = 'GroupRatio' FOR UPDATE;",
        "INSERT INTO claude_activation_guard SELECT 1 WHERE NOT (CASE "
        "WHEN JSON_VALID(@claude_group_ratio) THEN "
        f"CAST(JSON_UNQUOTE(JSON_EXTRACT(@claude_group_ratio, '$.\"{sync.CLAUDE_COMPLETION_GROUP}\"')) AS DECIMAL(10, 6)) "
        f"ELSE 0 END <=> {sync.CLAUDE_STABLE_GROUP_RATIO});",
    ]


def selected_prices(tags: tuple[str, ...]) -> dict[str, sync.ClaudeCnyPrice]:
    return {
        model: sync.CLAUDE_COMPLETION_PRICES[model]
        for _, model, _ in (sync.CLAUDE_COMPLETION_CHANNELS[tag] for tag in tags)
    }


def build_activation_sql(tags: tuple[str, ...], sources: dict[str, tuple[int, str]]) -> str:
    statements = pricing_transaction_start()
    for source, (source_id, fingerprint) in sources.items():
        source_tag = sync.sql_quote(source)
        statements.extend([
            f"SELECT id INTO @claude_source_lock FROM channels WHERE id = {source_id} FOR UPDATE;",
            "INSERT INTO claude_activation_guard SELECT 1 WHERE "
            f"(SELECT COUNT(*) FROM channels WHERE tag = {source_tag}) <> 1 OR NOT EXISTS("
            f"SELECT 1 FROM channels WHERE id = {source_id} AND tag = {source_tag} "
            f"AND {SOURCE_FINGERPRINT_SQL} = {sync.sql_quote(fingerprint)});",
        ])

    group = sync.sql_quote(sync.CLAUDE_COMPLETION_GROUP)
    base_url = f"REGEXP_REPLACE(source.base_url, {sync.sql_quote(ROUTE_BASE_URL_SUFFIX)}, '', 1, 1, 'c')"
    for tag in tags:
        source, model, priority = sync.CLAUDE_COMPLETION_CHANNELS[tag]
        source_id, _ = sources[source]
        target_tag = sync.sql_quote(tag)
        model_literal = sync.sql_quote(model)
        mapping = sync.sql_quote(json.dumps(sync.CLAUDE_COMPLETION_CHANNEL_MODELS[tag], separators=(",", ":")))
        statements.extend([
            f"SELECT id INTO @claude_target_lock FROM channels WHERE tag = {target_tag} FOR UPDATE;",
            "INSERT INTO claude_activation_guard SELECT 1 WHERE EXISTS("
            f"SELECT 1 FROM channels WHERE tag = {target_tag});",
            "INSERT INTO channels (type, `key`, status, name, weight, created_time, test_time, "
            "response_time, base_url, models, `group`, model_mapping, priority, auto_ban, tag, remark, settings) "
            f"SELECT 1, source.`key`, 1, {sync.sql_quote('Claude ' + model.removeprefix('claude-'))}, "
            f"100, @now, 0, 0, {base_url}, {model_literal}, {group}, {mapping}, {priority}, "
            f"1, {target_tag}, '独立 Claude 模型链路', '{{}}' FROM channels AS source WHERE source.id = {source_id};",
            "SET @claude_channel_id := LAST_INSERT_ID();",
            "INSERT INTO abilities (`group`, model, channel_id, enabled, priority, weight, tag) "
            f"VALUES ({group}, {model_literal}, @claude_channel_id, 1, {priority}, 100, {target_tag});",
        ])
    statements.extend(sync.claude_model_publish_statements(selected_prices(tags)))
    statements.append("COMMIT;")
    return "\n".join(statements) + "\n"


def run(tags: tuple[str, ...], apply: bool, pricing_only: bool = False) -> dict:
    states = inspect_routes(tags)
    pending = tuple(tag for tag in tags if states[tag] == "pending")
    if pricing_only and pending:
        raise RuntimeError("Claude price updates require existing dedicated channels")
    if pending or pricing_only:
        rate = sync.parse_json_option("GroupRatio").get(sync.CLAUDE_COMPLETION_GROUP)
        if rate != float(sync.CLAUDE_STABLE_GROUP_RATIO):
            raise RuntimeError("the Claude stable group does not have the verified pricing multiplier")
        if pricing_only:
            prices = selected_prices(tags)
            statements = pricing_transaction_start()
            statements.extend(sync.claude_model_publish_statements(prices, pricing_only=True))
            sql = "\n".join([*statements, "COMMIT;"])
        else:
            sql = build_activation_sql(pending, source_identities(pending))
        if apply:
            sync.mysql_exec(sql)
            states = inspect_routes(tags)
            if any(states[tag] != "enabled" for tag in pending):
                raise RuntimeError("the Claude activation could not be verified")
    report = {
        "mode": "apply" if apply else "dry-run",
        "routes": [
            {"model": sync.CLAUDE_COMPLETION_CHANNELS[tag][1], "state": states[tag]}
            for tag in tags
        ],
    }
    if pricing_only:
        report["prices_cny_per_million"] = {
            model: {field: str(value) for field, value in price._asdict().items()}
            for model, price in prices.items()
        }
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="preview without writing configuration (default)")
    mode.add_argument("--apply", action="store_true", help="publish the verified configuration")
    parser.add_argument("--pricing-only", action="store_true", help="update prices for existing routes")
    parser.add_argument("--model", action="append", choices=tuple(sync.CLAUDE_COMPLETION_PRICES))
    args = parser.parse_args()
    tags = selected_routes(args.model or [])
    try:
        if args.apply:
            with MODEL_SYNC_LOCK.open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                report = run(tags, apply=True, pricing_only=args.pricing_only)
        else:
            report = run(tags, apply=False, pricing_only=args.pricing_only)
    except (OSError, KeyError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        reason = str(exc) if type(exc) is RuntimeError else type(exc).__name__
        print(f"Claude route activation failed: {reason}", file=sys.stderr)
        return 1
    print(json.dumps(report, ensure_ascii=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
