#!/usr/bin/env python3
"""Configure the verified dragtokens Claude-Kiro Opus 5.5 route."""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import configure_claude_completion as completion
import sync_app_model_permissions as sync

TAG = sync.DRAGTOKENS_OPUS55_TAG
_, MODEL, PRIORITY = sync.CLAUDE_VERIFIED_BACKUP_CHANNELS[TAG]
BASE_URL = "https://dragtokens.com"
PRICE = sync.CLAUDE_COMPLETION_PRICES[MODEL]
PRICE_OPTIONS = (
    "ModelRatio", "CompletionRatio", "CacheRatio", "CreateCacheRatio",
    "ModelPrice", "billing_setting.billing_mode", "billing_setting.billing_expr",
)


def route_condition() -> str:
    return (
        sync.claude_completion_route_conditions(TAG)
        + f" AND c.base_url = {sync.sql_quote(BASE_URL)}"
    )


def stage_statements(key: str) -> list[str]:
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,120}", key):
        raise ValueError("Claude-Kiro credential format is invalid")
    tag = sync.sql_quote(TAG)
    model = sync.sql_quote(MODEL)
    group = sync.sql_quote(sync.CLAUDE_COMPLETION_GROUP)
    mapping = sync.sql_quote(json.dumps({MODEL: MODEL}, separators=(",", ":")))
    key_literal = sync.sql_quote(key)
    return [
        "SELECT id INTO @drag_id FROM channels WHERE tag = " + tag + " FOR UPDATE;",
        "INSERT INTO claude_activation_guard SELECT 1 WHERE @drag_id IS NOT NULL;",
        "INSERT INTO channels (type, `key`, status, name, weight, created_time, test_time, "
        "response_time, base_url, models, `group`, model_mapping, priority, auto_ban, tag, remark, settings) VALUES "
        f"(1, {key_literal}, 2, 'Claude Opus 5.5', 100, @now, 0, 0, {sync.sql_quote(BASE_URL)}, {model}, "
        f"{group}, {mapping}, {PRIORITY}, 0, {tag}, 'Verified Claude-Kiro', '{{}}');",
        "SET @drag_id = LAST_INSERT_ID();",
        "INSERT INTO abilities (`group`, model, channel_id, enabled, priority, weight, tag) "
        f"VALUES ({group}, {model}, @drag_id, 0, {PRIORITY}, 100, {tag});",
    ]


def select_staged_statements() -> list[str]:
    tag = sync.sql_quote(TAG)
    model = sync.sql_quote(MODEL)
    group = sync.sql_quote(sync.CLAUDE_COMPLETION_GROUP)
    return [
        f"SELECT c.id INTO @drag_id FROM channels AS c WHERE c.tag = {tag} FOR UPDATE;",
        "INSERT INTO claude_activation_guard SELECT 1 WHERE NOT EXISTS("
        f"SELECT 1 FROM channels AS c JOIN abilities AS a ON a.channel_id = c.id WHERE c.id = @drag_id "
        f"AND {route_condition()} AND c.status = 2 AND a.`group` = {group} AND a.model = {model} "
        f"AND a.tag = {tag} AND a.priority = {PRIORITY} AND a.enabled = 0);",
    ]


def publish_price_statements() -> list[str]:
    existing_model = f"model_name = {sync.sql_quote(MODEL)} AND status = 1 AND deleted_at IS NULL"
    return [
        f"SELECT id INTO @drag_model_id FROM models WHERE {existing_model} FOR UPDATE;",
        "INSERT INTO claude_activation_guard SELECT 1 WHERE @drag_model_id IS NULL;",
        *sync.claude_model_publish_statements({MODEL: PRICE}, pricing_only=True),
    ]


def enable_statements() -> list[str]:
    tag = sync.sql_quote(TAG)
    model = sync.sql_quote(MODEL)
    group = sync.sql_quote(sync.CLAUDE_COMPLETION_GROUP)
    return [
        "UPDATE channels SET status = 1 WHERE id = @drag_id AND status = 2;",
        "INSERT INTO claude_activation_guard SELECT 1 WHERE ROW_COUNT() <> 1;",
        f"UPDATE abilities SET enabled = 1 WHERE channel_id = @drag_id AND `group` = {group} "
        f"AND model = {model} AND tag = {tag} AND enabled = 0;",
        "INSERT INTO claude_activation_guard SELECT 1 WHERE ROW_COUNT() <> 1;",
    ]


def save_snapshot(path: Path) -> None:
    model = sync.sql_quote(MODEL)
    fields = ", ".join(sync.sql_quote(option) for option in PRICE_OPTIONS)
    model_path = sync.sql_quote("$." + json.dumps(MODEL))
    snapshot = {
        "pricing": sync.mysql(
            f"SELECT `key`, JSON_EXTRACT(`value`, {model_path}) FROM options "
            f"WHERE `key` IN ({fields}) ORDER BY `key`"
        ),
        "metadata": sync.mysql(
            f"SELECT id, description, updated_time FROM models WHERE model_name = {model} AND deleted_at IS NULL"
        ),
        "recent_settlement": sync.mysql(
            f"SELECT COUNT(*), COALESCE(SUM(quota),0), MAX(id) FROM logs "
            f"WHERE model_name = {model} AND type = 2 AND created_at >= UNIX_TIMESTAMP() - 86400"
        ),
        "admin_wallet": sync.mysql("SELECT quota, used_quota FROM users WHERE id = 1"),
    }
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        json.dump(snapshot, out, ensure_ascii=False)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("status", "stage", "price", "enable"))
    parser.add_argument("--snapshot", type=Path)
    args = parser.parse_args()
    try:
        with completion.MODEL_SYNC_LOCK.open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.action == "status":
                print(completion.inspect_routes((TAG,))[TAG])
                return 0
            statements = completion.pricing_transaction_start()
            if args.action == "stage":
                statements += stage_statements(sys.stdin.read().strip())
            else:
                statements += select_staged_statements()
                if args.action == "price":
                    if args.snapshot is None:
                        raise ValueError("a new private pricing snapshot path is required")
                    save_snapshot(args.snapshot)
                    statements += publish_price_statements()
                else:
                    # Reassert the verified price in the same transaction as activation.
                    statements += publish_price_statements() + enable_statements()
            sync.mysql_exec("\n".join([*statements, "COMMIT;"]))
            print("Claude Opus 5.5 " + {"stage": "staged", "price": "price updated", "enable": "enabled"}[args.action])
    except (OSError, RuntimeError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
        print(f"Claude Opus 5.5 configuration failed ({type(exc).__name__})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
