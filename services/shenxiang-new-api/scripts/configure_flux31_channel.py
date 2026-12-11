#!/usr/bin/env python3
"""Stage FLUX 3.1 privately, then publish against a verified wallet receipt."""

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

import sync_app_model_permissions as permissions

MODEL = permissions.FLUX31_MODEL
TAG = permissions.FLUX31_CHANNEL_TAG
KIND = permissions.FLUX31_CHANNEL_TYPE
BASE_URL = permissions.FLUX31_BASE_URL
GROUPS = permissions.FLUX31_PUBLIC_GROUPS
PRICE = permissions.FLUX31_PRICE_CNY
ADMIN = permissions.ADMIN_SYSTEM_TOKEN_USER_ID
TOKEN = permissions.TOKEN_PROFILES["image"][0]
PATH = "/v1/images/generations"
PRICE_VERSION = "flux31-cny-20261210"
q = permissions.sql_quote


def price_statements():
    price = permissions.decimal_to_expr_literal(PRICE / permissions.usd_exchange_rate())
    path = q('$."' + MODEL + '"')
    return [
        "INSERT INTO options (`key`,`value`) VALUES "
        f"('ModelPrice',JSON_OBJECT({q(MODEL)},{price})) "
        f"ON DUPLICATE KEY UPDATE `value`=JSON_SET(COALESCE(NULLIF(`value`,''),'{{}}'),{path},{price});",
        *(
            f"UPDATE options SET `value`=JSON_REMOVE(`value`,{path}) WHERE `key`={q(option)};"
            for option in ("ModelRatio", "CompletionRatio", "billing_setting.billing_mode", "billing_setting.billing_expr")
        ),
    ]


def ensure_isolated(channel_id, *, staged):
    checks = [
        f"SELECT COUNT(*) FROM channels WHERE id <> {channel_id} AND "
        f"FIND_IN_SET({q(MODEL)},REPLACE(COALESCE(models,''),' ','')) > 0",
        "SELECT COUNT(*) FROM abilities WHERE enabled=1 AND "
        f"channel_id <> {channel_id} AND model={q(MODEL)}",
    ]
    if staged:
        checks.extend((
            f"SELECT COUNT(*) FROM models WHERE deleted_at IS NULL AND model_name={q(MODEL)}",
            f"SELECT COUNT(*) FROM abilities WHERE channel_id={channel_id} AND enabled=1",
        ))
    if any(permissions.mysql(check) != [["0"]] for check in checks):
        raise ValueError("FLUX 3.1 已有冲突的模型或路由")


def stage(key):
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,160}", key):
        raise ValueError("上游令牌格式无效")
    channel_id, state = permissions.flux31_channel_state()
    if state not in {"absent", "staged"}:
        raise ValueError("FLUX 3.1 渠道已上架或配置异常")
    ensure_isolated(channel_id, staged=True)
    if state == "staged":
        digest = hashlib.sha256(key.encode()).hexdigest()
        rows = permissions.mysql(f"SELECT SHA2(`key`,256) FROM channels WHERE id={channel_id}")
        if len(rows) != 1 or not hmac.compare_digest(rows[0][0], digest):
            raise ValueError("暂存渠道已经使用其他凭据")
        permissions.ensure_admin_staged_token_models("image", [MODEL])
        return {"state": state, "channel_id": channel_id}
    statements = [
        "START TRANSACTION;",
        *price_statements(),
        "INSERT INTO channels (type,`key`,status,name,weight,created_time,test_time,response_time,"
        "base_url,models,`group`,model_mapping,priority,auto_ban,tag,remark,channel_info) VALUES "
        f"({KIND},{q(key)},1,'FLUX 3.1',100,UNIX_TIMESTAMP(),0,0,{q(BASE_URL)},"
        f"'','internal','{{}}',0,0,{q(TAG)},'管理员验证后上架','{{}}');",
        "COMMIT;",
    ]
    permissions.mysql_exec("\n".join(statements))
    channel_id, state = permissions.flux31_channel_state()
    if state != "staged":
        raise ValueError("未能确认 FLUX 3.1 暂存渠道")
    permissions.ensure_admin_staged_token_models("image", [MODEL])
    return {"state": state, "channel_id": channel_id}


def check_receipt(channel_id, receipt_id, *, edit=False):
    rows = permissions.mysql_raw(
        "SELECT l.quota,l.other FROM logs l JOIN channels c ON c.id=l.channel_id "
        "JOIN tokens t ON t.id=l.token_id "
        f"WHERE l.id={receipt_id} AND l.channel_id={channel_id} AND l.model_name={q(MODEL)} "
        f"AND l.user_id={ADMIN} AND l.type=2 AND t.user_id={ADMIN} AND t.name={q(TOKEN)} "
        "AND t.status=1 AND t.deleted_at IS NULL AND l.created_at>=c.created_time"
    )
    if len(rows) != 1:
        raise ValueError("没有找到该渠道的管理员验收流水")
    quota, metadata = rows[0]
    audit = json.loads(metadata)
    quota_per_unit = Decimal(permissions.option_value("QuotaPerUnit") or "500000")
    expected = int((PRICE * quota_per_unit / permissions.usd_exchange_rate())
                   .quantize(Decimal("1"), ROUND_HALF_UP))
    checks = {
        "request_path": "/v1/images/edits" if edit else PATH, "billing_source": "wallet", "group_ratio": 1,
        "flux31_price_version": PRICE_VERSION, "image_output_count": 1,
        "charged_quota": expected,
    }
    dimensions = (audit.get("image_width"), audit.get("image_height"))
    if dimensions not in {(1024, 1024), (1536, 1024), (1024, 1536)} or int(quota) != expected or any(
        audit.get(key) != value for key, value in checks.items()
    ):
        raise ValueError("管理员验收流水与图片规格或钱包扣费不符")


def publish(receipt_id):
    channel_id, state = permissions.flux31_channel_state()
    if state not in {"staged", "published"}:
        raise ValueError("需要先暂存 FLUX 3.1 渠道")
    ensure_isolated(channel_id, staged=state == "staged")
    check_receipt(channel_id, receipt_id)
    if state == "published":
        return {"state": state, "token_caches_deleted": permissions.retry_pending_token_cache_deletes()}
    model, tag, groups = q(MODEL), q(TAG), q(",".join(GROUPS))
    route = permissions.flux31_public_route_conditions("c")
    targets = permissions.canonical_image_token_join()
    missing = f"model_limits_enabled=1 AND FIND_IN_SET({model},REPLACE(COALESCE(model_limits,''),' ',''))=0"
    keys = permissions.mysql_raw(f"SELECT `key` FROM tokens {targets} WHERE {missing}")
    description = "FLUX 3.1：支持 1024×1024 文生图，每次生成一张，¥0.165／张。"
    endpoints = json.dumps({"image-generation": PATH}, separators=(",", ":"))
    statements = [
        "START TRANSACTION;",
        *price_statements(),
        f"UPDATE channels SET models={model},`group`={groups} WHERE id={channel_id} AND tag={tag} "
        f"AND status=1 AND type={KIND} AND base_url={q(BASE_URL)} AND models='' AND `group`='internal' "
        "AND CHAR_LENGTH(COALESCE(`key`,''))>=20 AND model_mapping='{}';",
        "INSERT INTO models (model_name,description,icon,tags,endpoints,status,sync_official,"
        "created_time,updated_time,name_rule) "
        f"SELECT {model},{q(description)},'Flux','image,flux',{q(endpoints)},1,0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),0 "
        f"FROM channels c WHERE c.id={channel_id} AND {route} "
        f"AND NOT EXISTS (SELECT 1 FROM models WHERE model_name={model} AND deleted_at IS NULL);",
        *(
            "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
            f"SELECT {q(group)},{model},c.id,1,c.priority,c.weight,c.tag FROM channels c WHERE c.id={channel_id} AND {route} "
            "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);"
            for group in GROUPS
        ),
        f"UPDATE tokens {targets} SET model_limits=CONCAT_WS(',',NULLIF(model_limits,''),{model}) "
        f"WHERE {missing} AND EXISTS (SELECT 1 FROM channels c WHERE c.id={channel_id} AND {route});",
        "COMMIT;",
    ]
    refreshed = permissions.commit_token_updates(statements, [row[0] for row in keys])
    if permissions.flux31_channel_state()[1] != "published":
        raise ValueError("未能确认 FLUX 3.1 上架状态")
    return {"state": "published", "token_caches_deleted": refreshed}


def refresh_edit(receipt_id):
    channel_id, state = permissions.flux31_channel_state()
    if state != "published":
        raise ValueError("需要已经上架的 FLUX 3.1 渠道")
    ensure_isolated(channel_id, staged=False)
    check_receipt(channel_id, receipt_id, edit=True)
    description = "FLUX 3.1：文生图与单参考图编辑，可选 1024×1024、1536×1024 或 1024×1536 JPEG，¥0.165／张。"
    endpoints = json.dumps({"image-generation": PATH, "image-edit": "/v1/images/edits"}, separators=(",", ":"))
    route = permissions.flux31_public_route_conditions("c")
    permissions.mysql_exec(
        f"UPDATE models SET description={q(description)},endpoints={q(endpoints)},updated_time=UNIX_TIMESTAMP() "
        f"WHERE model_name={q(MODEL)} AND deleted_at IS NULL AND status=1 "
        f"AND EXISTS (SELECT 1 FROM channels c WHERE c.id={channel_id} AND {route});"
    )
    return {"state": state, "channel_id": channel_id, "verified_edit_receipt": receipt_id}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--stage", action="store_true", help="read the upstream credential on stdin")
    actions.add_argument("--publish", action="store_true")
    actions.add_argument("--refresh-edit", action="store_true", help="update the published listing after a verified editing receipt")
    actions.add_argument("--status", action="store_true")
    parser.add_argument("--receipt", type=int, metavar="LOG_ID")
    args = parser.parse_args()
    if (args.publish or args.refresh_edit) and (args.receipt is None or args.receipt <= 0):
        parser.error("publishing or refreshing requires a positive --receipt")
    if args.receipt is not None and not (args.publish or args.refresh_edit):
        parser.error("--receipt requires --publish or --refresh-edit")
    try:
        with open("/tmp/shenxiang-new-api-model-sync.lock", "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.stage:
                credential = getpass.getpass("上游令牌：") if sys.stdin.isatty() else sys.stdin.readline(512).strip()
                result = stage(credential)
            elif args.refresh_edit:
                result = refresh_edit(args.receipt)
            elif args.publish:
                result = publish(args.receipt)
            else:
                channel_id, state = permissions.flux31_channel_state()
                result = {"state": state, "channel_id": channel_id}
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (OSError, subprocess.SubprocessError, ValueError, ArithmeticError):
        # DB errors can include statement contents, including a staged secret.
        print("FLUX 3.1 配置失败，请核对隔离状态、报价与管理员验收流水。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
