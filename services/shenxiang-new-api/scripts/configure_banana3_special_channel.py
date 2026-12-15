#!/usr/bin/env python3
"""Stage and publish the separate 4K Banana 3 image channel."""

import argparse
import fcntl
import getpass
import hashlib
import hmac
import json
import re
import sys
from decimal import ROUND_HALF_UP, Decimal

import sync_app_model_permissions as permissions

MODEL = permissions.BANANA3_SPECIAL_MODEL
TAG = permissions.BANANA3_SPECIAL_TAG
BASE = permissions.BANANA3_SPECIAL_BASE_URL
q = permissions.sql_quote
PRICE_VERSION = "banana3-special-cny-v1"
ENDPOINTS = {"image-generation": "/v1/images/generations", "image-edit": "/v1/images/edits"}
CHECKS = {
    "generate-1k": ("image-generation", "1K", 1024),
    "generate-2k": ("image-generation", "2K", 2048),
    "generate-4k": ("image-generation", "4K", 4096),
    "edit-4k": ("image-edit", "4K", 4096),
}


def stage(key):
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,160}", key):
        raise ValueError("上游令牌格式无效")
    channel_id, state = permissions.banana3_special_channel_state()
    if state == "staged":
        rows = permissions.mysql(f"SELECT SHA2(`key`,256) FROM channels WHERE id={channel_id}")
        if len(rows) != 1 or not hmac.compare_digest(rows[0][0], hashlib.sha256(key.encode()).hexdigest()):
            raise ValueError("已有其他凭据的暂存渠道")
        return channel_id
    if state != "absent":
        raise ValueError("专用渠道已存在或配置有冲突")
    existing = permissions.mysql(
        f"SELECT (SELECT count(*) FROM channels WHERE FIND_IN_SET({q(MODEL)},REPLACE(COALESCE(models,''),' ',''))) + "
        f"(SELECT count(*) FROM models WHERE model_name={q(MODEL)} AND deleted_at IS NULL)"
    )
    if existing != [["0"]]:
        raise ValueError("专用模型已占用")
    permissions.mysql_exec(
        "INSERT INTO channels (type,`key`,status,name,weight,created_time,test_time,response_time,"
        "base_url,models,`group`,model_mapping,priority,auto_ban,tag,channel_info) VALUES "
        f"(24,{q(key)},1,'banana 3特价',100,UNIX_TIMESTAMP(),0,0,{q(BASE)},'','internal',"
        f"{q(permissions.BANANA3_SPECIAL_MAPPING)},0,0,{q(TAG)},'{{}}');"
    )
    channel_id, state = permissions.banana3_special_channel_state()
    if state != "staged":
        raise ValueError("暂存渠道校验失败")
    return channel_id


def verify_receipts(channel_id, receipt_args):
    pairs = [re.fullmatch(r"([a-z0-9-]+)=([1-9][0-9]{0,17})", value) for value in receipt_args]
    if any(pair is None for pair in pairs):
        raise ValueError("验收流水格式无效")
    receipts = {pair[1]: int(pair[2]) for pair in pairs}
    if receipts.keys() != CHECKS.keys() or len(set(receipts.values())) != len(pairs) or len(pairs) != len(CHECKS):
        raise ValueError("需要独立的 1K、2K、4K 文生图以及 4K 编辑验收流水")
    quota = Decimal(permissions.option_value("QuotaPerUnit") or "500000")
    expected = int((permissions.BANANA3_SPECIAL_PRICE * quota / permissions.usd_exchange_rate())
                   .quantize(Decimal("1"), ROUND_HALF_UP))
    token = q(permissions.TOKEN_PROFILES["image"][0])
    for name, (endpoint, resolution, pixels) in CHECKS.items():
        rows = permissions.mysql_raw(
            f"SELECT l.quota,l.other FROM logs l JOIN tokens t ON t.id=l.token_id JOIN channels c ON c.id=l.channel_id "
            f"WHERE l.id={receipts[name]} AND c.id={channel_id} AND l.model_name={q(MODEL)} "
            f"AND l.user_id=1 AND l.type=2 AND t.user_id=1 AND t.name={token} "
            "AND t.status=1 AND t.deleted_at IS NULL AND l.created_at>=c.created_time"
        )
        if len(rows) != 1:
            raise ValueError(f"未找到管理员验收流水（{name}）")
        actual, raw = rows[0]
        audit = json.loads(raw)
        required = dict(request_path=ENDPOINTS[endpoint], billing_source="wallet",
                        banana3_price_version=PRICE_VERSION, image_resolution=resolution,
                        image_output_count=1, charged_quota=expected, image_width=pixels, image_height=pixels,
                        image_format="jpeg")
        if int(actual) != expected or any(audit.get(k) != v for k, v in required.items()):
            raise ValueError(f"交付尺寸、图片格式或计费校验失败（{name}）")


def publish(channel_id, receipt_args):
    verify_receipts(channel_id, receipt_args)
    model = q(MODEL)
    path = q(f'$."{MODEL}"')
    endpoints = q(json.dumps(ENDPOINTS, separators=(",", ":")))
    compatibility = permissions.decimal_to_expr_literal(permissions.BANANA3_SPECIAL_PRICE / permissions.usd_exchange_rate())
    route = f"c.id={channel_id} AND {permissions.banana3_special_route_conditions('c')}"
    statements = [
        "START TRANSACTION;",
        f"UPDATE channels c SET c.models={model},c.`group`='default' WHERE c.id={channel_id} "
        f"AND {permissions.banana3_special_route_conditions('c', staged=True)};",
        "INSERT INTO options (`key`,`value`) "
        f"SELECT 'ModelPrice',JSON_OBJECT({model},{compatibility}) FROM channels c WHERE {route} "
        f"ON DUPLICATE KEY UPDATE `value`=JSON_SET(COALESCE(NULLIF(`value`,''),'{{}}'),{path},{compatibility});",
        f"UPDATE options SET `value`=JSON_REMOVE(`value`,{path}) WHERE JSON_VALID(`value`) AND "
        "`key` IN ('ModelRatio','CompletionRatio','billing_setting.billing_mode','billing_setting.billing_expr') "
        f"AND EXISTS (SELECT 1 FROM channels c WHERE {route});",
        "INSERT INTO models (model_name,description,icon,tags,vendor_id,endpoints,status,sync_official,"
        "created_time,updated_time,name_rule) "
        f"SELECT {model},'支持文生图和参考图编辑，最高 4K。¥0.12／张。','Gemini.Color','image,gemini',6,"
        f"{endpoints},1,0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),0 FROM channels c WHERE {route} "
        f"AND NOT EXISTS (SELECT 1 FROM models WHERE model_name={model} AND deleted_at IS NULL);",
        "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
        f"SELECT 'default',{model},c.id,1,c.priority,c.weight,c.tag FROM channels c WHERE {route} "
        "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);",
        "COMMIT;",
    ]
    permissions.mysql_exec("\n".join(statements))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--stage", action="store_true")
    action.add_argument("--publish", action="store_true")
    action.add_argument("--status", action="store_true")
    parser.add_argument("--receipt", action="append", default=[])
    args = parser.parse_args()
    try:
        with open("/tmp/shenxiang-new-api-model-sync.lock", "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.stage:
                key = getpass.getpass("上游令牌：") if sys.stdin.isatty() else sys.stdin.readline(512).strip()
                stage(key)
            if args.publish:
                channel_id, state = permissions.banana3_special_channel_state()
                if state not in {"staged", "published"}:
                    raise ValueError("需要可验证的专用渠道")
                publish(channel_id, args.receipt)
            channel_id, state = permissions.banana3_special_channel_state()
            if (args.publish and state != "published") or (args.stage and state != "staged"):
                raise ValueError("渠道状态校验失败")
        print(json.dumps({"channel_id": channel_id, "state": state}))
        return 0
    except Exception:
        print("banana 3特价渠道操作未通过，检查渠道状态和验收流水。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
