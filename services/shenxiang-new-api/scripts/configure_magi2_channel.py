#!/usr/bin/env python3
"""Stage Magi-2 privately and publish it only after a verified admin receipt."""

import argparse
import fcntl
import getpass
import hashlib
import hmac
import json
import re
import sys
from decimal import Decimal, ROUND_HALF_UP

import sync_app_model_permissions as permissions

MODEL = permissions.MAGI2_VIDEO_MODEL
MAGI2_MODEL = MODEL
TAG = permissions.MAGI2_VIDEO_CHANNEL_TAG
GROUPS = permissions.MAGI2_VIDEO_GROUPS
BASE_URL = permissions.MAGI2_VIDEO_BASE_URL
LEGACY_PRICE_VERSION = "magi-2-cny-20261210"
PRICE_VERSION = "magi-2-cny-20261211"
TOKEN_NAME = permissions.TOKEN_PROFILES["video"][0]
ADMIN_USER = permissions.ADMIN_SYSTEM_TOKEN_USER_ID
PRICE_PER_SECOND_CNY = Decimal("0.616")
LEGACY_DESCRIPTION = "Magi-2 1080P 参考生视频｜人民币 ¥2.464/次｜必须上传 1 张参考图片；固定 4 秒、16:9、1080P H.264 MP4"
DESCRIPTION = "Magi-2 单图生视频｜人民币 ¥0.616/秒｜4 或 6 秒、横屏或竖屏、1080P H.264 MP4"
q = permissions.sql_quote


class ConfigurationError(RuntimeError):
    pass


def magi2_channel_state() -> tuple[int, str]:
    return permissions.magi2_video_channel_state()


def ensure_isolated(channel_id: int, staged: bool) -> None:
    queries = [
        "SELECT COUNT(*) FROM channels WHERE "
        f"id<>{channel_id} AND FIND_IN_SET({q(MODEL)},REPLACE(COALESCE(models,''),' ',''))>0",
        "SELECT COUNT(*) FROM abilities WHERE "
        f"enabled=1 AND channel_id<>{channel_id} AND model={q(MODEL)}",
    ]
    if staged:
        queries += [
            f"SELECT COUNT(*) FROM abilities WHERE channel_id={channel_id} AND enabled=1",
        ]
    if any(permissions.mysql(query) != [["0"]] for query in queries):
        raise ConfigurationError("Magi-2 已有冲突的模型或路由")
    if staged:
        catalog_rows = permissions.mysql(
            "SELECT description,icon,tags,vendor_id,endpoints,status,sync_official,name_rule "
            f"FROM models WHERE model_name={q(MODEL)} AND deleted_at IS NULL"
        )
        expected_catalog_row = [
            DESCRIPTION,
            "",
            "video,magi",
            "13",
            '{"openai-video":"/v1/videos"}',
            "1",
            "0",
            "0",
        ]
        # Older releases could register the row before publication. Reuse only an exact match.
        legacy_catalog_row = [LEGACY_DESCRIPTION, *expected_catalog_row[1:]]
        if len(catalog_rows) > 1 or (catalog_rows and catalog_rows[0] not in (expected_catalog_row, legacy_catalog_row)):
            raise ConfigurationError("Magi-2 已有冲突的模型或路由")


def stage(credential: str) -> dict[str, object]:
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,160}", credential):
        raise ConfigurationError("上游令牌格式无效")
    channel_id, state = permissions.magi2_video_channel_state()
    if state not in {"absent", "staged"}:
        raise ConfigurationError("Magi-2 渠道已上架或配置异常")
    ensure_isolated(channel_id, staged=True)
    if state == "staged":
        rows = permissions.mysql(f"SELECT SHA2(`key`,256) FROM channels WHERE id={channel_id}")
        digest = hashlib.sha256(credential.encode()).hexdigest()
        if len(rows) != 1 or not hmac.compare_digest(rows[0][0], digest):
            raise ConfigurationError("暂存渠道已使用其他凭据")
    else:
        mapping = "{}"
        permissions.mysql_exec(
            "INSERT INTO channels (type,`key`,status,name,weight,created_time,test_time,response_time,"
            "base_url,models,`group`,model_mapping,priority,auto_ban,tag,remark,channel_info) VALUES "
            f"(55,{q(credential)},1,'Magi-2 1080P',100,UNIX_TIMESTAMP(),0,0,{q(BASE_URL)},"
            f"'','internal',{q(mapping)},0,0,{q(TAG)},'管理员验收后上架','{{}}');"
        )
        channel_id, state = permissions.magi2_video_channel_state()
        if state != "staged":
            raise ConfigurationError("未能确认 Magi-2 暂存渠道")
        ensure_isolated(channel_id, staged=True)
    cache_deletes = permissions.ensure_admin_staged_token_models("video", [MODEL])
    return {"state": "staged", "channel_id": channel_id, "admin_token_caches_deleted": cache_deletes}


def check_receipt(channel_id: int, receipt: int) -> bool:
    rows = permissions.mysql_raw(
        "SELECT l.quota,l.other,t.quota,t.status,"
        "JSON_UNQUOTE(JSON_EXTRACT(t.private_data,'$.billing_source')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.private_data,'$.result_url')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.playground_media.item.metadata.width')) ,"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.playground_media.item.metadata.height')) ,"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.playground_media.item.metadata.output_verified')) ,"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.playground_media.item.metadata.actual_bytes')) ,"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.playground_media.item.metadata.duration')) "
        "FROM logs l JOIN tokens ON tokens.id=l.token_id "
        f"{permissions.canonical_media_token_join('video')} "
        "JOIN channels c ON c.id=l.channel_id "
        "JOIN tasks t ON t.task_id=JSON_UNQUOTE(JSON_EXTRACT(l.other,'$.task_id')) "
        "AND t.user_id=l.user_id AND t.channel_id=l.channel_id "
        "AND JSON_EXTRACT(t.private_data,'$.token_id')=l.token_id "
        f"WHERE l.id={receipt} AND l.channel_id={channel_id} AND l.model_name={q(MODEL)} "
        f"AND l.user_id={ADMIN_USER} AND l.type=2 AND tokens.user_id={ADMIN_USER} "
        "AND tokens.status=1 "
        "AND l.created_at>=c.created_time AND t.created_at>=c.created_time "
        # A completion record may share the task ID and carry zero quota.
        "AND NOT EXISTS (SELECT 1 FROM logs adjustment WHERE adjustment.user_id=l.user_id "
        "AND adjustment.id<>l.id AND adjustment.type IN (2,6) AND adjustment.quota<>0 "
        "AND JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID(adjustment.other),adjustment.other,'{}'),"
        "'$.task_id'))=t.task_id)"
    )
    if len(rows) != 1:
        raise ConfigurationError("没有找到该渠道对应的管理员 Magi-2 流水")
    log_quota, raw_other, task_quota, status, funding, result_url, width, height, verified, actual_bytes, duration = rows[0]
    info = json.loads(raw_other)
    seconds = info.get("video_seconds")
    version = info.get("magi2_price_version")
    ratio = info.get("video_aspect_ratio")
    if version == LEGACY_PRICE_VERSION and ratio is None:
        ratio = "16:9"
    expanded = (seconds, ratio, width, height, version) == (6, "9:16", "1080", "1920", PRICE_VERSION)
    original = (seconds, ratio, width, height) == (4, "16:9", "1920", "1080") and version in (PRICE_VERSION, LEGACY_PRICE_VERSION)
    if not (original or expanded):
        raise ConfigurationError("Magi-2 验收流水的时长、画幅或价格版本不匹配")
    quota_per_unit = Decimal(permissions.option_value("QuotaPerUnit") or "500000")
    expected = int((PRICE_PER_SECOND_CNY * seconds * quota_per_unit / permissions.usd_exchange_rate()).quantize(
        Decimal("1"), ROUND_HALF_UP,
    ))
    if (status != "SUCCESS" or funding != "wallet" or int(log_quota) != expected or int(task_quota) != expected
            or info.get("billing_source") != "wallet" or info.get("group_ratio") != 1
            or info.get("video_resolution") != "1080P" or info.get("request_path") != "/v1/videos"
            or not result_url or duration != str(seconds) or verified != "true"
            or not actual_bytes.isdigit() or int(actual_bytes) < 1000):
        raise ConfigurationError("Magi-2 真实 MP4 产物或人民币钱包结算与验收条件不符")
    return expanded


def publish(receipt: int) -> dict[str, object]:
    channel_id, state = permissions.magi2_video_channel_state()
    if state not in {"staged", "published"}:
        raise ConfigurationError("需要先暂存 Magi-2 渠道")
    ensure_isolated(channel_id, staged=state == "staged")
    expanded = check_receipt(channel_id, receipt)
    if expanded or state == "staged":
        description = DESCRIPTION if expanded else LEGACY_DESCRIPTION
        catalog_rate = PRICE_PER_SECOND_CNY if expanded else PRICE_PER_SECOND_CNY * 4
        groups = q(",".join(GROUPS))
        route = (f"c.id={channel_id} AND c.tag={q(TAG)} AND c.type=55 AND c.status=1 "
                 f"AND c.base_url={q(BASE_URL)} AND c.models={q(MODEL)} AND c.`group`={groups} "
                 "AND c.model_mapping='{}' AND CHAR_LENGTH(COALESCE(c.`key`,''))>=20")
        price = permissions.decimal_to_expr_literal(catalog_rate / permissions.usd_exchange_rate())
        path = q('$."' + MODEL + '"')
        statements = ["START TRANSACTION;"]
        if state == "staged":
            statements.append(
                f"UPDATE channels SET models={q(MODEL)},`group`={groups} WHERE id={channel_id} "
                f"AND tag={q(TAG)} AND type=55 AND status=1 AND base_url={q(BASE_URL)} "
                "AND models='' AND `group`='internal' AND model_mapping='{}' "
                "AND CHAR_LENGTH(COALESCE(`key`,''))>=20;",
            )
        statements.extend([
            "INSERT INTO options (`key`,`value`) "
            f"SELECT 'ModelPrice',JSON_OBJECT({q(MODEL)},{price}) FROM channels c WHERE {route} "
            "ON DUPLICATE KEY UPDATE `value`=JSON_SET(COALESCE(NULLIF(`value`,''),'{}'),"
            f"{path},{price});",
            "INSERT INTO models (model_name,description,icon,tags,vendor_id,endpoints,status,sync_official,"
            "created_time,updated_time,name_rule) "
            f"SELECT {q(MODEL)},{q(description)},'', 'video,magi',13,"
            "'{\"openai-video\":\"/v1/videos\"}',1,0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),0 "
            f"FROM channels c WHERE {route} AND NOT EXISTS ("
            f"SELECT 1 FROM models WHERE model_name={q(MODEL)} AND deleted_at IS NULL);",
            f"UPDATE models SET description={q(description)},updated_time=UNIX_TIMESTAMP() "
            f"WHERE model_name={q(MODEL)} AND deleted_at IS NULL AND description<>{q(description)} "
            f"AND EXISTS (SELECT 1 FROM channels c WHERE {route});",
        ])
        if state == "staged":
            statements.extend(
                "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
                f"SELECT {q(group)},{q(MODEL)},c.id,1,c.priority,c.weight,c.tag FROM channels c WHERE {route} "
                "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);"
                for group in GROUPS
            )
        statements.append("COMMIT;")
        permissions.mysql_exec("\n".join(statements))
    if permissions.magi2_video_channel_state()[1] != "published":
        raise ConfigurationError("未能确认 Magi-2 正式渠道")
    profiles = permissions.model_lists()
    if MODEL not in profiles["video"]:
        raise ConfigurationError("Magi-2 未进入已发布视频模型列表")
    user_tokens = permissions.sync_user_video_tokens(profiles)
    return {"state": "published", **user_tokens}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--stage", action="store_true", help="read upstream credential on stdin")
    actions.add_argument("--publish", action="store_true")
    actions.add_argument("--status", action="store_true")
    parser.add_argument("--receipt", type=int)
    args = parser.parse_args()
    try:
        with open("/tmp/shenxiang-new-api-model-sync.lock", "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.stage:
                credential = getpass.getpass("上游令牌：") if sys.stdin.isatty() else sys.stdin.readline(512).strip()
                result = stage(credential)
            elif args.publish:
                if not args.receipt or args.receipt < 1:
                    raise ConfigurationError("需要管理员验收流水 ID")
                result = publish(args.receipt)
            else:
                result = {"state": permissions.magi2_video_channel_state()[1]}
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except ConfigurationError as error:
        print(str(error), file=sys.stderr)
        return 1
    except (ArithmeticError, OSError, RuntimeError, ValueError):
        print("Magi-2 渠道操作失败，请核对数据库、钱包流水和模型配置。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
