#!/usr/bin/env python3
"""Stage Nano Banana 3 privately and publish after verified New API receipts."""

from __future__ import annotations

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


MODEL = permissions.BANANA3_MODEL
TAG = permissions.BANANA3_CHANNEL_TAG
CHANNEL_TYPE = permissions.BANANA3_CHANNEL_TYPE
BASE_URL = permissions.BANANA3_BASE_URL
PUBLIC_GROUPS = permissions.BANANA3_PUBLIC_GROUPS
OUTPUT_CNY = permissions.BANANA3_OUTPUT_CNY
ADMIN_USER = permissions.ADMIN_SYSTEM_TOKEN_USER_ID
TOKEN_NAME = permissions.TOKEN_PROFILES["image"][0]
PRICE_VERSION = "banana3-cny-20261209"
EIGHT_K_PRICE_VERSION = "banana3-8k-cny-20261210"
EIGHT_K_PUBLIC_OPTION = "NanoBanana3Public8K"
q = permissions.sql_quote

ENDPOINTS = {
    "image-generation": "/v1/images/generations",
    "image-edit": "/v1/images/edits",
    "gemini": f"/v1beta/models/{MODEL}:generateContent",
    "openai": "/v1/chat/completions",
}
CATALOG_ENDPOINTS = {**ENDPOINTS, "gemini": "/v1beta/models/{model}:generateContent"}
RECEIPTS = {
    "generate-1k": ("image-generation", "1K"),
    "generate-2k": ("image-generation", "2K"),
    "generate-4k": ("image-generation", "4K"),
    "edit-1k": ("image-edit", "1K"),
    "native-1k": ("gemini", "1K"),
    "chat-1k": ("openai", "1K"),
}
DESCRIPTION = (
    "Gemini Nano Banana 3：支持图片生成和编辑。按实际交付图片张数和请求分辨率计费，"
    "1K ¥0.132／张，2K ¥0.176／张，4K ¥0.231／张。"
    "8K 预留，开通前需验证渠道能力和价格。"
)
EIGHT_K_DESCRIPTION = (
    "Gemini Nano Banana 3：支持图片生成和编辑。按实际交付图片张数和请求分辨率计费，"
    "1K ¥0.132／张，2K ¥0.176／张，4K ¥0.231／张，8K ¥0.253／张。"
    "8K 支持 8192×8192、1:1 非透明 JPEG 文生图。"
)


class ConfigurationError(RuntimeError):
    pass


def ensure_isolated(channel_id: int, *, staged: bool) -> None:
    queries = [
        f"SELECT COUNT(*) FROM channels WHERE id <> {channel_id} AND "
        f"FIND_IN_SET({q(MODEL)},REPLACE(COALESCE(models,''),' ','')) > 0",
        f"SELECT COUNT(*) FROM abilities WHERE enabled = 1 AND channel_id <> {channel_id} AND model = {q(MODEL)}",
    ]
    if staged:
        queries += [
            f"SELECT COUNT(*) FROM models WHERE deleted_at IS NULL AND model_name = {q(MODEL)}",
            f"SELECT COUNT(*) FROM abilities WHERE channel_id = {channel_id} AND enabled = 1",
        ]
    if any(permissions.mysql(query) != [["0"]] for query in queries):
        raise ConfigurationError("Banana 3 已有冲突的模型或路由")


def price_statements() -> list[str]:
    price = permissions.decimal_to_expr_literal(OUTPUT_CNY["1K"] / permissions.usd_exchange_rate())
    path = q('$."' + MODEL + '"')
    statements = [
        "INSERT INTO options (`key`,`value`) VALUES "
        f"('ModelPrice',JSON_OBJECT({q(MODEL)},{price})) "
        f"ON DUPLICATE KEY UPDATE `value`=JSON_SET(COALESCE(NULLIF(`value`,''),'{{}}'),{path},{price});",
    ]
    for name in ("ModelRatio", "CompletionRatio", "billing_setting.billing_mode", "billing_setting.billing_expr"):
        statements.append(f"UPDATE options SET `value`=JSON_REMOVE(`value`,{path}) WHERE `key`={q(name)};")
    return statements


def stage(key: str) -> dict[str, str]:
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,160}", key):
        raise ConfigurationError("上游令牌格式无效")
    channel_id, state = permissions.banana3_channel_state()
    if state not in {"absent", "staged"}:
        raise ConfigurationError("Banana 3 渠道已上架或配置异常")
    ensure_isolated(channel_id, staged=True)
    if state == "staged":
        digest_rows = permissions.mysql(f"SELECT SHA2(`key`,256) FROM channels WHERE id = {channel_id}")
        if len(digest_rows) != 1 or not hmac.compare_digest(
            digest_rows[0][0], hashlib.sha256(key.encode()).hexdigest()
        ):
            raise ConfigurationError("暂存渠道已经使用其他凭据")
        return {"state": "staged"}

    statements = [
        "START TRANSACTION;",
        *price_statements(),
        "INSERT INTO channels (type,`key`,status,name,weight,created_time,test_time,response_time,"
        "base_url,models,`group`,model_mapping,priority,auto_ban,tag,remark,channel_info) VALUES "
        f"({CHANNEL_TYPE},{q(key)},1,'Gemini Nano Banana 3',100,UNIX_TIMESTAMP(),0,0,"
        f"{q(BASE_URL)},'','internal','{{}}',0,0,{q(TAG)},'管理员验证后上架','{{}}');",
        "COMMIT;",
    ]
    permissions.mysql_exec("\n".join(statements))
    if permissions.banana3_channel_state()[1] != "staged":
        raise ConfigurationError("未能确认暂存渠道")
    return {"state": "staged"}


def parse_receipts(values: list[str]) -> dict[str, int]:
    receipts: dict[str, int] = {}
    for value in values:
        name, separator, log_id = value.partition("=")
        if not separator or name not in RECEIPTS or name in receipts or not re.fullmatch(r"[1-9][0-9]{0,17}", log_id):
            raise ConfigurationError("无效的管理员验收流水")
        receipts[name] = int(log_id)
    if receipts.keys() != RECEIPTS.keys() or len(set(receipts.values())) != len(receipts):
        raise ConfigurationError("需要各接口和 1K、2K、4K 的独立管理员验收流水")
    return receipts


def check_receipts(channel_id: int, receipts: dict[str, int]) -> None:
    if set(receipts) != set(RECEIPTS) or len(set(receipts.values())) != len(receipts):
        raise ConfigurationError("管理员验收流水不完整")
    for name, (endpoint, resolution) in RECEIPTS.items():
        check_receipt(channel_id, receipts[name], name, endpoint, resolution)


def check_receipt(channel_id: int, log_id: int, name: str, endpoint: str, resolution: str) -> None:
    rows = permissions.mysql_raw(
        "SELECT l.quota,l.other FROM logs l JOIN channels c ON c.id=l.channel_id "
        "JOIN tokens t ON t.id=l.token_id "
        f"WHERE l.id={log_id} AND l.channel_id={channel_id} AND l.model_name={q(MODEL)} "
        f"AND l.user_id={ADMIN_USER} AND l.type=2 AND t.user_id={ADMIN_USER} AND t.name={q(TOKEN_NAME)} "
        "AND t.status=1 AND t.deleted_at IS NULL AND l.created_at>=c.created_time"
    )
    if len(rows) != 1:
        raise ConfigurationError(f"没有找到对应的管理员验收流水（{name}）")
    raw_quota, raw_other = rows[0]
    other = json.loads(raw_other)
    quota_per_unit = Decimal(permissions.option_value("QuotaPerUnit") or "500000")
    expected = int((OUTPUT_CNY[resolution] * quota_per_unit / permissions.usd_exchange_rate())
                   .quantize(Decimal("1"), ROUND_HALF_UP))
    audit = {
        "request_path": ENDPOINTS[endpoint],
        "billing_source": "wallet",
        "banana3_price_version": PRICE_VERSION,
        "image_resolution": resolution,
        "image_output_count": 1,
        "charged_quota": expected,
    }
    if resolution == "8K":
        audit.update(banana3_price_version=EIGHT_K_PRICE_VERSION, image_width=8192, image_height=8192,
                     image_format="jpeg")
    if int(raw_quota) != expected or any(other.get(key) != value for key, value in audit.items()):
        raise ConfigurationError(f"接口、图片产物或结算不匹配（{name}）")


def publish_eight_k(values: list[str]) -> dict[str, str]:
    receipt = re.fullmatch(r"generate-8k=([1-9][0-9]{0,17})", values[0]) if len(values) == 1 else None
    if receipt is None:
        raise ConfigurationError("需要提供 8K 管理员验收流水")
    channel_id, state = permissions.banana3_channel_state()
    if state != "published":
        raise ConfigurationError("需要先上架 Banana 3 渠道")
    ensure_isolated(channel_id, staged=False)
    if permissions.mysql(
        f"SELECT COUNT(*) FROM models WHERE model_name={q(MODEL)} AND status=1 AND deleted_at IS NULL"
    ) != [["1"]]:
        raise ConfigurationError("未找到唯一启用的 Banana 3 模型条目")
    check_receipt(channel_id, int(receipt[1]), "generate-8k", "image-generation", "8K")
    permissions.mysql_exec(
        "START TRANSACTION;\n"
        f"UPDATE models SET description={q(EIGHT_K_DESCRIPTION)},updated_time=UNIX_TIMESTAMP() "
        f"WHERE model_name={q(MODEL)} AND status=1 AND deleted_at IS NULL;\n"
        "INSERT INTO options (`key`,`value`) "
        f"VALUES ({q(EIGHT_K_PUBLIC_OPTION)},'true') ON DUPLICATE KEY UPDATE `value`='true';\n"
        "COMMIT;"
    )
    if permissions.option_value(EIGHT_K_PUBLIC_OPTION) != "true":
        raise ConfigurationError("未能确认 Banana 3 8K 开关")
    return {"state": "published", "eight_k": "enabled"}


def publish_statements(channel_id: int) -> list[str]:
    groups = ",".join(PUBLIC_GROUPS)
    model, tag = q(MODEL), q(TAG)
    endpoints = q(json.dumps(CATALOG_ENDPOINTS, separators=(",", ":")))
    route = permissions.banana3_public_route_conditions("c")
    return [
        "START TRANSACTION;",
        *price_statements(),
        f"UPDATE channels SET models={model},`group`={q(groups)} WHERE id={channel_id} AND tag={tag} "
        f"AND status=1 AND type={CHANNEL_TYPE} AND base_url={q(BASE_URL)} AND models='' AND `group`='internal' "
        "AND CHAR_LENGTH(COALESCE(`key`,''))>=20 AND model_mapping='{}';",
        "INSERT INTO models (model_name,description,icon,tags,vendor_id,endpoints,status,sync_official,"
        "created_time,updated_time,name_rule) "
        f"SELECT {model},{q(DESCRIPTION)},'Gemini.Color','image,gemini',6,{endpoints},1,0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),0 "
        f"FROM channels c WHERE c.id={channel_id} AND {route} "
        f"AND NOT EXISTS (SELECT 1 FROM models WHERE model_name={model} AND deleted_at IS NULL);",
        *(
            "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
            f"SELECT {q(group)},{model},c.id,1,c.priority,c.weight,c.tag FROM channels c WHERE c.id={channel_id} AND {route} "
            "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);"
            for group in PUBLIC_GROUPS
        ),
        f"UPDATE tokens {permissions.canonical_image_token_join()} "
        f"SET model_limits=CONCAT_WS(',',NULLIF(model_limits,''),{model}) "
        f"WHERE {image_tokens_missing_model()} "
        f"AND EXISTS (SELECT 1 FROM channels c WHERE c.id={channel_id} AND {route});",
        "COMMIT;",
    ]


def image_tokens_missing_model() -> str:
    return (
        "model_limits_enabled=1 AND "
        f"FIND_IN_SET({q(MODEL)},REPLACE(COALESCE(model_limits,''),' ',''))=0"
    )


def publish(receipts: dict[str, int]) -> dict[str, int | str]:
    channel_id, state = permissions.banana3_channel_state()
    if state not in {"staged", "published"}:
        raise ConfigurationError("需要先暂存 Banana 3 渠道")
    ensure_isolated(channel_id, staged=state == "staged")
    check_receipts(channel_id, receipts)
    if state == "published":
        return {"state": state, "token_caches_deleted": permissions.retry_pending_token_cache_deletes()}

    rows = permissions.mysql_raw(
        f"SELECT `key` FROM tokens {permissions.canonical_image_token_join()} WHERE {image_tokens_missing_model()}"
    )
    refreshed = permissions.commit_token_updates(publish_statements(channel_id), [row[0] for row in rows])
    if permissions.banana3_channel_state()[1] != "published":
        raise ConfigurationError("未能确认 Banana 3 上架状态")
    return {"state": "published", "token_caches_deleted": refreshed}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--stage", action="store_true", help="read upstream credential on stdin")
    actions.add_argument("--publish", action="store_true")
    actions.add_argument("--publish-8k", action="store_true")
    actions.add_argument("--status", action="store_true")
    parser.add_argument("--receipt", action="append", default=[], metavar="CAPABILITY=LOG_ID")
    parser.add_argument("--compatibility-scope", choices=("generate-content",))
    args = parser.parse_args()
    try:
        with open("/tmp/shenxiang-new-api-model-sync.lock", "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.stage:
                credential = getpass.getpass("上游令牌：") if sys.stdin.isatty() else sys.stdin.readline(512).strip()
                result = stage(credential)
            elif args.publish:
                if args.compatibility_scope != "generate-content":
                    raise ConfigurationError("请明确批准仅上架已验收的 GenerateContent 兼容功能")
                result = publish(parse_receipts(args.receipt))
            elif args.publish_8k:
                result = publish_eight_k(args.receipt)
            else:
                result = {"state": permissions.banana3_channel_state()[1]}
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except ConfigurationError as error:
        print(str(error), file=sys.stderr)
    except (ArithmeticError, AttributeError, KeyError, OSError, RuntimeError, ValueError, subprocess.SubprocessError):
        print("Banana 3 渠道操作失败，请核对数据库、缓存和计价配置。", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
