#!/usr/bin/env python3
"""Stage HappyWan video channels and publish after verified administrator receipts."""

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

MODELS = permissions.HAPPYWAN_VIDEO_MODELS
GROUPS = permissions.HAPPYWAN_VIDEO_GROUPS
BASE_URL = permissions.HAPPYWAN_VIDEO_BASE_URL
RESOLUTIONS = ("480P", "720P", "1080P")
PRICE_VERSION = "happywan-cny-20261210"
TOKEN_NAME = "星人视频生成令牌"
TOKEN_OWNER = permissions.ADMIN_SYSTEM_TOKEN_USER_ID
BASE_RATE = {"happywan": Decimal("0.330"), "happywan-prime": Decimal("0.495")}
DESCRIPTION = {
    "happywan": "HappyWan 支持 2–45 秒、6 种画幅、参考图和首尾帧。480P / 720P / 1080P 分别为 ¥0.33 / ¥0.66 / ¥1.32 每秒。",
    "happywan-prime": "HappyWan Prime 支持 2–45 秒、6 种画幅、参考图和首尾帧。480P / 720P / 1080P 分别为 ¥0.495 / ¥0.99 / ¥1.98 每秒。",
}
q = permissions.sql_quote


class ConfigurationError(RuntimeError):
    pass


def ensure_isolated(model, channel_id, staged):
    queries = [
        "SELECT COUNT(*) FROM channels WHERE "
        f"id<>{channel_id} AND FIND_IN_SET({q(model)},REPLACE(COALESCE(models,''),' ',''))>0",
        "SELECT COUNT(*) FROM abilities WHERE "
        f"enabled=1 AND channel_id<>{channel_id} AND model={q(model)}",
    ]
    if staged:
        queries += [
            f"SELECT COUNT(*) FROM models WHERE model_name={q(model)} AND deleted_at IS NULL",
            f"SELECT COUNT(*) FROM abilities WHERE channel_id={channel_id} AND enabled=1",
        ]
    if any(permissions.mysql(query) != [["0"]] for query in queries):
        raise ConfigurationError(f"{model} 已有冲突的模型或路由")


def stage(credential):
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,160}", credential):
        raise ConfigurationError("上游令牌格式无效")
    statements = ["START TRANSACTION;"]
    channels = {}
    for model in MODELS:
        channel_id, state = permissions.happywan_video_channel_state(model)
        if state not in {"absent", "staged"}:
            raise ConfigurationError(f"{model} 渠道已上架或配置异常")
        ensure_isolated(model, channel_id, staged=True)
        if state == "staged":
            digest = hashlib.sha256(credential.encode()).hexdigest()
            rows = permissions.mysql(f"SELECT SHA2(`key`,256) FROM channels WHERE id={channel_id}")
            if len(rows) != 1 or len(rows[0]) != 1 or not hmac.compare_digest(rows[0][0], digest):
                raise ConfigurationError(f"{model} 暂存渠道使用其他凭据")
        else:
            statements.append(
                "INSERT INTO channels (type,`key`,status,name,weight,created_time,test_time,response_time,"
                "base_url,models,`group`,model_mapping,priority,auto_ban,tag,remark,channel_info) VALUES "
                f"(55,{q(credential)},1,{q(model)},100,UNIX_TIMESTAMP(),0,0,{q(BASE_URL)},"
                f"'','internal','{{}}',0,0,{q(permissions.happywan_video_tag(model))},'管理员验收后上架','{{}}');"
            )
    if len(statements) > 1:
        permissions.mysql_exec("\n".join([*statements, "COMMIT;"]))
    for model in MODELS:
        channel_id, state = permissions.happywan_video_channel_state(model)
        if state != "staged":
            raise ConfigurationError(f"未能确认 {model} 暂存渠道")
        channels[model] = channel_id
    token_caches_deleted = permissions.ensure_admin_staged_token_models("video", list(MODELS))
    return {"state": "staged", "channels": channels, "token_caches_deleted": token_caches_deleted}


def parse_receipts(values, tiers=("480P",)):
    required = {(model, tier) for model in MODELS for tier in tiers}
    result = {}
    for value in values:
        parsed = re.fullmatch(r"(happywan(?:-prime)?)/(480P|720P|1080P)=([1-9][0-9]{0,17})", value)
        if parsed is None or parsed.groups()[:2] in result:
            raise ConfigurationError("无效的 HappyWan 验收流水，格式为 模型/分辨率=日志ID")
        model, resolution, receipt = parsed.groups()
        result[model, resolution] = int(receipt)
    if result.keys() != required or len(set(result.values())) != len(required):
        raise ConfigurationError("各模型和指定分辨率均需要独立的管理员验收流水")
    return result


def check_receipt(model, resolution, channel_id, receipt):
    rows = permissions.mysql_raw(
        "SELECT l.quota,l.other,t.quota,t.status,"
        "JSON_UNQUOTE(JSON_EXTRACT(t.private_data,'$.billing_source')),"
        "CHAR_LENGTH(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.private_data,'$.result_url')),'')) "
        "FROM logs l JOIN tokens tok ON tok.id=l.token_id "
        "JOIN channels c ON c.id=l.channel_id "
        "JOIN tasks t ON t.task_id=JSON_UNQUOTE(JSON_EXTRACT(l.other,'$.task_id')) "
        "AND t.user_id=l.user_id AND t.channel_id=l.channel_id "
        f"WHERE l.id={receipt} AND l.channel_id={channel_id} AND l.model_name={q(model)} "
        f"AND l.user_id={TOKEN_OWNER} AND l.type=2 AND tok.user_id={TOKEN_OWNER} AND tok.name={q(TOKEN_NAME)} "
        "AND tok.status=1 AND tok.deleted_at IS NULL AND l.created_at>=c.created_time "
        "AND t.created_at>=c.created_time"
    )
    if len(rows) != 1:
        raise ConfigurationError(f"没有找到 {model}/{resolution} 管理员验收流水")
    log_quota, raw_other, task_quota, status, funding, result_len = rows[0]
    info = json.loads(raw_other)
    seconds = info.get("video_seconds")
    if type(seconds) is not int or not 2 <= seconds <= 45:
        raise ConfigurationError(f"{model}/{resolution} 流水缺少有效时长")
    expected_price = BASE_RATE[model] * (2 ** RESOLUTIONS.index(resolution)) * seconds
    quota_per_unit = Decimal(permissions.option_value("QuotaPerUnit") or "500000")
    expected = int((expected_price * quota_per_unit / permissions.usd_exchange_rate()).quantize(
        Decimal("1"), ROUND_HALF_UP,
    ))
    if (status != "SUCCESS" or funding != "wallet" or int(result_len) <= 0
            or int(log_quota) != expected or int(task_quota) != expected
            or info.get("billing_source") != "wallet" or info.get("group_ratio") != 1
            or info.get("happywan_price_version") != PRICE_VERSION
            or info.get("video_resolution") != resolution or info.get("request_path") != "/v1/videos"):
        raise ConfigurationError(f"{model}/{resolution} 产物或钱包结算不符")


def publish_statements(model, channel_id):
    tag = q(permissions.happywan_video_tag(model))
    group = q(",".join(GROUPS))
    route = (f"c.id={channel_id} AND c.tag={tag} AND c.type=55 AND c.status=1 "
             f"AND c.base_url={q(BASE_URL)} AND c.models={q(model)} AND c.`group`={group} "
             "AND c.model_mapping='{}' AND CHAR_LENGTH(COALESCE(c.`key`,''))>=20")
    price = permissions.decimal_to_expr_literal(BASE_RATE[model] / permissions.usd_exchange_rate())
    path = q('$."' + model + '"')
    return [
        f"UPDATE channels SET models={q(model)},`group`={group} WHERE id={channel_id} AND tag={tag} "
        f"AND type=55 AND status=1 AND base_url={q(BASE_URL)} AND models='' AND `group`='internal' "
        "AND model_mapping='{}' AND CHAR_LENGTH(COALESCE(`key`,''))>=20;",
        "INSERT INTO options (`key`,`value`) "
        f"SELECT 'ModelPrice',JSON_OBJECT({q(model)},{price}) FROM channels c WHERE {route} "
        "ON DUPLICATE KEY UPDATE "
        f"`value`=JSON_SET(COALESCE(NULLIF(`value`,''),'{{}}'),{path},{price});",
        "INSERT INTO models (model_name,description,icon,tags,vendor_id,endpoints,status,sync_official,"
        "created_time,updated_time,name_rule) "
        f"SELECT {q(model)},{q(DESCRIPTION[model])},'Alibaba','video,happywan',0,"
        "'{\"openai-video\":\"/v1/videos\"}',1,0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),0 "
        f"FROM channels c WHERE {route} AND NOT EXISTS ("
        f"SELECT 1 FROM models WHERE model_name={q(model)} AND deleted_at IS NULL);",
        *(
            "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
            f"SELECT {q(name)},{q(model)},c.id,1,c.priority,c.weight,c.tag FROM channels c WHERE {route} "
            "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);"
            for name in GROUPS
        ),
    ]


def publish(receipts):
    statements = ["START TRANSACTION;"]
    for model in MODELS:
        channel_id, state = permissions.happywan_video_channel_state(model)
        if state not in {"staged", "published"}:
            raise ConfigurationError(f"需要先暂存 {model}")
        ensure_isolated(model, channel_id, staged=state == "staged")
        check_receipt(model, "480P", channel_id, receipts[model, "480P"])
        if state == "staged":
            statements += publish_statements(model, channel_id)
    if len(statements) > 1:
        permissions.mysql_exec("\n".join([*statements, "COMMIT;"]))
    if any(permissions.happywan_video_channel_state(model)[1] != "published" for model in MODELS):
        raise ConfigurationError("未能确认 HappyWan 上架")
    profiles = permissions.model_lists()
    if not set(MODELS).issubset(profiles["video"]):
        raise ConfigurationError("未能确认 HappyWan 已进入视频令牌权限")
    return {"state": "published", **permissions.sync_user_video_tokens(profiles)}


def refresh_public_descriptions(receipts):
    updates = []
    for model in MODELS:
        channel_id, state = permissions.happywan_video_channel_state(model)
        if state != "published":
            raise ConfigurationError(f"{model} 尚未公开")
        ensure_isolated(model, channel_id, staged=False)
        for tier in RESOLUTIONS[1:]:
            check_receipt(model, tier, channel_id, receipts[model, tier])
        updates.append(f"UPDATE models SET description={q(DESCRIPTION[model])},updated_time=UNIX_TIMESTAMP() "
                       f"WHERE model_name={q(model)} AND deleted_at IS NULL AND status=1;")
    permissions.mysql_exec("\n".join(["START TRANSACTION;", *updates, "COMMIT;"]))
    return {"state": "published", "descriptions_updated": list(MODELS)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--stage", action="store_true", help="read upstream credential on stdin")
    actions.add_argument("--publish", action="store_true")
    actions.add_argument("--refresh", action="store_true", help="verify public 720P/1080P receipts and refresh descriptions")
    actions.add_argument("--status", action="store_true")
    parser.add_argument("--receipt", action="append", default=[])
    args = parser.parse_args()
    try:
        with open("/tmp/shenxiang-new-api-model-sync.lock", "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.stage:
                credential = getpass.getpass("上游令牌：") if sys.stdin.isatty() else sys.stdin.readline(512).strip()
                result = stage(credential)
            elif args.publish:
                result = publish(parse_receipts(args.receipt))
            elif args.refresh:
                result = refresh_public_descriptions(parse_receipts(args.receipt, RESOLUTIONS[1:]))
            else:
                result = {model: permissions.happywan_video_channel_state(model)[1] for model in MODELS}
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except ConfigurationError as error:
        print(str(error), file=sys.stderr)
        return 1
    except (RuntimeError, ValueError, ArithmeticError, OSError):
        print("HappyWan 渠道操作失败，请核对发布状态和数据库连接", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
