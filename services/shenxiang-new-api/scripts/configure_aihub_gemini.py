#!/usr/bin/env python3
"""Stage, publish or withdraw AIHub primaries for existing Gemini text models.

Use the live release checkout. Stage reads a dedicated supplier key from stdin;
it creates no public abilities. Verify each staged channel using the admin Codex
token before publishing. Withdraw disables only the selected primary routes.
"""

from __future__ import annotations

import argparse
import fcntl
import getpass
import json
import re
import subprocess
import sys
from pathlib import Path

import sync_app_model_permissions as sync
from zwaca_gemini import (
    AIHUB_CHANNEL_BY_MODEL, AIHUB_PRIORITY, AIHUB_URL, BASE_URL, CHANNEL_BY_MODEL, PUBLIC_GROUPS,
)

q = sync.sql_quote
GROUPS = q(",".join(PUBLIC_GROUPS))
GROUP_LIST = ",".join(map(q, PUBLIC_GROUPS))


def require(condition: str) -> str:
    # A duplicate primary key aborts the non-interactive mysql batch before COMMIT.
    return f"INSERT INTO gemini_guard SELECT 1 WHERE NOT COALESCE(({condition}), 0);"


def route_statements(action: str, model: str) -> list[str]:
    tag = q(AIHUB_CHANNEL_BY_MODEL[model])
    fallback = q(CHANNEL_BY_MODEL[model])
    name = q(model)
    statements = [
        "SET @primary_id = NULL;",
        f"SELECT id INTO @primary_id FROM channels WHERE tag={tag} FOR UPDATE;",
    ]
    if action == "withdraw":
        return statements + [
            require(f"EXISTS(SELECT 1 FROM channels WHERE id=@primary_id AND BINARY tag={tag} "
                    f"AND type=1 AND BINARY base_url={q(AIHUB_URL)} AND BINARY models={name})"),
            "UPDATE abilities SET enabled=0 WHERE channel_id=@primary_id;",
            "UPDATE channels SET status=2,`group`='internal' WHERE id=@primary_id;",
        ]

    # Refuse to add coverage, republish a hidden model, or mask a missing fallback.
    statements += [
        "SET @fallback_id = NULL;",
        f"SELECT id INTO @fallback_id FROM channels WHERE tag={fallback} FOR UPDATE;",
        require(f"(SELECT COUNT(*) FROM models WHERE BINARY model_name={name} "
                "AND status=1 AND deleted_at IS NULL AND FIND_IN_SET('codex',tags)>0)=1"),
        require(f"EXISTS(SELECT 1 FROM channels WHERE id=@fallback_id AND BINARY tag={fallback} "
                f"AND status=1 AND type=1 AND BINARY base_url={q(BASE_URL)} AND BINARY models={name} "
                f"AND BINARY `group`={GROUPS} AND priority < {AIHUB_PRIORITY} "
                "AND TRIM(COALESCE(model_mapping,'')) IN ('','{}'))"),
        require(f"(SELECT COUNT(DISTINCT `group`) FROM abilities WHERE channel_id=@fallback_id "
                f"AND BINARY model={name} AND BINARY tag={fallback} AND enabled=1 "
                f"AND priority < {AIHUB_PRIORITY} AND BINARY `group` IN ({GROUP_LIST}))={len(PUBLIC_GROUPS)}"),
        require(f"NOT EXISTS(SELECT 1 FROM abilities a JOIN channels c ON c.id=a.channel_id "
                f"WHERE a.model={name} AND a.enabled=1 AND c.status=1 AND a.channel_id<>@fallback_id)"),
    ]
    if action == "stage":
        return statements + [
            require("@primary_id IS NULL"),
            "INSERT INTO channels (type,`key`,status,name,weight,created_time,base_url,models,"
            "`group`,priority,auto_ban,tag,remark,channel_info) "
            f"VALUES (1,@supplier_key,1,{q('Gemini ' + model.removeprefix('gemini-'))},100,UNIX_TIMESTAMP(),"
            f"{q(AIHUB_URL)},{name},'internal',{AIHUB_PRIORITY},1,{tag},'Gemini 文本主线路','{{}}');",
        ]

    if action != "publish":
        raise ValueError("unknown route action")
    return statements + [
        require(f"EXISTS(SELECT 1 FROM channels WHERE id=@primary_id AND BINARY tag={tag} "
                f"AND type=1 AND status=1 AND BINARY base_url={q(AIHUB_URL)} AND BINARY models={name} "
                f"AND `group`='internal' AND priority={AIHUB_PRIORITY} AND weight=100 "
                "AND CHAR_LENGTH(`key`)>=20 AND COALESCE(model_mapping,'') IN ('','{}') "
                "AND COALESCE(param_override,'') IN ('','{}') AND COALESCE(header_override,'') IN ('','{}'))"),
        require("NOT EXISTS(SELECT 1 FROM abilities WHERE channel_id=@primary_id AND enabled=1)"),
        f"UPDATE channels SET `group`={GROUPS} WHERE id=@primary_id;",
        "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
        f"SELECT `group`,model,@primary_id,1,{AIHUB_PRIORITY},100,{tag} FROM abilities "
        f"WHERE channel_id=@fallback_id AND enabled=1 AND BINARY model={name} AND BINARY tag={fallback} "
        f"AND BINARY `group` IN ({GROUP_LIST}) "
        "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);",
        require(f"(SELECT COUNT(*) FROM abilities WHERE channel_id=@primary_id AND enabled=1 "
                f"AND BINARY model={name} AND BINARY tag={tag} AND priority={AIHUB_PRIORITY})={len(PUBLIC_GROUPS)}"),
    ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("stage", "publish", "withdraw"))
    parser.add_argument("models", nargs="+", choices=tuple(AIHUB_CHANNEL_BY_MODEL))
    parser.add_argument("--apply", action="store_true", help="default: offline preview only")
    parser.add_argument("--canary-passed", action="store_true", help="confirm Chat and Responses on each staged route")
    args = parser.parse_args()
    models = list(dict.fromkeys(args.models))
    sql = ["CREATE TEMPORARY TABLE gemini_guard (failure TINYINT PRIMARY KEY);",
           "INSERT INTO gemini_guard VALUES (1);", "START TRANSACTION;"]
    for model in models:
        sql.extend(route_statements(args.action, model))
    sql.append("COMMIT;")
    if not args.apply:
        print("Offline preview only:", args.action, ",".join(models))
        print("\n".join(sql))
        return
    if args.action == "publish" and not args.canary_passed:
        parser.error("verify the staged routes with the admin Codex token first")
    if args.action == "stage":
        key = getpass.getpass("Supplier key: ") if sys.stdin.isatty() else sys.stdin.readline(200).strip()
        if not re.fullmatch(r"sk-[a-zA-Z0-9_-]{20,160}", key):
            parser.error("invalid supplier credential")
        # mysql_exec sends the session variable on stdin, never in argv or a preview.
        sql.insert(0, f"SET @supplier_key={q(key)};")
    with open("/var/lock/shenxiang-new-api-release.lock", "a") as release, \
            open("/tmp/shenxiang-new-api-model-sync.lock", "a") as lock:
        fcntl.flock(release, fcntl.LOCK_SH | fcntl.LOCK_NB)
        fcntl.flock(lock, fcntl.LOCK_EX)
        commit = json.loads((sync.ROOT / "release-manifest.json").read_text())["repo_commit"]
        checkout = sync.ROOT / "release-state" / "checkouts" / commit
        if not re.fullmatch("[a-f0-9]{40}", commit) or Path(__file__).resolve().parent != checkout / "services/shenxiang-new-api/scripts":
            parser.error("run from the current manifest checkout")
        if (subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=checkout, text=True).strip() != commit
                or subprocess.check_output(["git", "status", "--porcelain"], cwd=checkout)):
            parser.error("release checkout has drifted")
        sync.mysql_exec("\n".join(sql))
    print(args.action, ",".join(models))


if __name__ == "__main__":
    main()
