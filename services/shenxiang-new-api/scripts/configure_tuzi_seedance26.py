#!/usr/bin/env python3
"""Stage and publish the Tuzi Seedance 2.6 models after admin verification."""

import argparse
import fcntl
import getpass
import hashlib
import hmac
import json
import re
import sys
from decimal import Decimal, InvalidOperation, ROUND_DOWN
from pathlib import Path

import sync_app_model_permissions as permissions

MODELS = permissions.SEEDANCE26_VIDEO_MODELS
TAG = permissions.SEEDANCE26_VIDEO_TAG
ORIGIN = permissions.MAGI2_VIDEO_BASE_URL
GROUPS = permissions.MAGI2_VIDEO_GROUPS
q = permissions.sql_quote
PRICE_FILE = Path(__file__).resolve().parents[1] / "src-patch/dto/seedance26_prices.json"


def price_table():
    return json.loads(PRICE_FILE.read_text(encoding="utf-8"), parse_float=Decimal)


def description(model, rates):
    name = "Seedance 2.6 Flash" if model == MODELS[1] else "Seedance 2.6"
    prices = "；".join(
        f"{resolution.upper()} 无输入视频 ¥{without:.2f} / 有输入视频 ¥{with_video:.2f}"
        for resolution, (without, with_video) in rates.items()
    )
    references = "10 图、5 视频、5 音频" if model == MODELS[1] else "30 图、10 视频、10 音频"
    return (
        f"{name} 可生成 4–30 秒的带音轨 MP4。支持文生视频、首帧或首尾帧图生视频、参考素材生成、视频编辑和延长。"
        "POST /v1/videos 提交，GET /v1/videos/{id} 查询。content 可包含文字和参考素材，"
        f"最多 {references}。ratio 可用 adaptive 或常见画幅，首帧、首尾帧、编辑和延长使用 adaptive。"
        "duration=-1 自动定时长，编辑必须用 -1；omni_reference_task_type 选择 auto、reference、edit 或 extend。"
        "generate_audio 请省略或设为 true，watermark 控制水印，暂不支持静音、MOV 和返回尾帧图片。"
        f"成功任务按视频用量结算，每百万视频 tokens 的价格为 {prices}。"
    )


def stage(key):
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,160}", key):
        raise ValueError("兔子令牌格式无效")
    channel_id, state = permissions.seedance26_channel_state()
    if state == "absent":
        for model in MODELS:
            if permissions.mysql(
                "SELECT COUNT(*) FROM channels WHERE "
                f"FIND_IN_SET({q(model)},REPLACE(COALESCE(models,''),' ',''))>0"
            ) != [["0"]] or permissions.mysql(
                f"SELECT COUNT(*) FROM models WHERE model_name={q(model)} AND deleted_at IS NULL"
            ) != [["0"]]:
                raise ValueError("存在同名渠道或目录模型")
        permissions.mysql_exec(
            "INSERT INTO channels (type,`key`,status,name,weight,created_time,test_time,response_time,"
            "base_url,models,`group`,model_mapping,priority,auto_ban,tag,remark,channel_info) VALUES "
            f"(55,{q(key)},1,'Seedance 2.6',100,UNIX_TIMESTAMP(),0,0,{q(ORIGIN)},"
            f"'','internal','{{}}',0,0,{q(TAG)},'Seedance 2.6 / Flash 管理员验收','{{}}');"
        )
        channel_id, state = permissions.seedance26_channel_state()
    if state != "staged":
        raise ValueError("渠道不处于暂存状态")
    expected_hash = hashlib.sha256(key.encode()).hexdigest()
    hashes = permissions.mysql(f"SELECT SHA2(`key`,256) FROM channels WHERE id={channel_id}")
    if len(hashes) != 1 or not hmac.compare_digest(hashes[0][0], expected_hash):
        raise ValueError("暂存渠道凭据不符")
    permissions.ensure_admin_staged_token_models("video", list(MODELS))
    return {"state": state, "channel_id": channel_id}


def check_receipt(channel_id, model, task_id):
    if not re.fullmatch(r"task_[A-Za-z0-9]{10,60}", task_id):
        raise ValueError("验收任务 ID 格式无效")
    rows = permissions.mysql(
        "SELECT t.status,t.quota,JSON_UNQUOTE(JSON_EXTRACT(t.private_data,'$.result_url')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.private_data,'$.billing_source')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.private_data,'$.billing_context.model_ratio')),"
        "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.usage.completion_tokens')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.usage.total_tokens')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.data.usage.completion_tokens')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.data.usage.total_tokens')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.metadata.usage.completion_tokens')),"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.metadata.usage.total_tokens')),"
        "IF(JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.billing_usage.source'))='settled_task',"
        "JSON_UNQUOTE(JSON_EXTRACT(t.data,'$.billing_usage.video_tokens')),NULL),'0'),"
        "IF(JSON_EXTRACT(t.private_data,'$.billing_adjustment') IS NULL,'true',"
        "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(t.private_data,'$.billing_adjustment.logged')),'false')) "
        "FROM tasks t JOIN channels c ON c.id=t.channel_id JOIN tokens ON tokens.id="
        "JSON_EXTRACT(t.private_data,'$.token_id') "
        f"{permissions.canonical_media_token_join('video')} "
        f"WHERE t.task_id={q(task_id)} AND t.user_id=1 AND tokens.user_id=1 AND t.channel_id={channel_id} "
        f"AND JSON_UNQUOTE(JSON_EXTRACT(t.properties,'$.origin_model_name'))={q(model)} "
        "AND t.submit_time>=c.created_time AND tokens.status=1"
    )
    if (len(rows) != 1 or rows[0][0] != "SUCCESS" or int(rows[0][1]) <= 0
            or not rows[0][2].startswith("/pg/media/files/u-1/") or rows[0][3] != "wallet"):
        raise ValueError("管理员出片及钱包结算未通过验收")
    _, quota, _, _, rate, usage, settlement = rows[0]
    expected = int((Decimal(rate) * int(usage)).to_integral_value(rounding=ROUND_DOWN))
    if expected <= 0 or abs(expected - int(quota)) > 1 or settlement != "true":
        raise ValueError("管理员用量和最终扣费不一致")


def publish(task_ids):
    channel_id, state = permissions.seedance26_channel_state()
    if state not in ("staged", "published"):
        raise ValueError("需先配置 Seedance 2.6 暂存渠道")
    for model, task_id in zip(MODELS, task_ids, strict=True):
        check_receipt(channel_id, model, task_id)
    rates = price_table()
    statements = ["START TRANSACTION;"]
    if state == "staged":
        statements.append(
            f"UPDATE channels SET models={q(','.join(MODELS))},`group`={q(','.join(GROUPS))},"
            "remark='Seedance 2.6 / Flash 视频生成' "
            f"WHERE id={channel_id} AND tag={q(TAG)} AND status=1 AND models='' AND `group`='internal';"
        )
    route = (
        f"id={channel_id} AND tag={q(TAG)} AND status=1 AND type=55 AND base_url={q(ORIGIN)} "
        f"AND model_mapping='{{}}' AND models={q(','.join(MODELS))} AND `group`={q(','.join(GROUPS))}"
    )
    for model in MODELS:
        public_description = q(description(model, rates[model]))
        statements.extend([
            "INSERT INTO models (model_name, description, icon, tags, vendor_id, endpoints, status,"
            "sync_official, created_time, updated_time, name_rule) "
            f"SELECT {q(model)}, {public_description}, 'Doubao.Color', 'video,doubao,seedance', 4,"
            " '{\"openai-video\":\"/v1/videos\"}',1,0,UNIX_TIMESTAMP(),UNIX_TIMESTAMP(),0 "
            f"WHERE EXISTS (SELECT 1 FROM channels WHERE {route}) "
            f"AND NOT EXISTS (SELECT 1 FROM models WHERE model_name={q(model)} AND deleted_at IS NULL);",
            "UPDATE models SET status=1,sync_official=0,updated_time=UNIX_TIMESTAMP(),"
            f"description={public_description} WHERE model_name={q(model)} AND deleted_at IS NULL "
            f"AND EXISTS (SELECT 1 FROM channels WHERE {route});",
        ])
        statements.extend(
            "INSERT INTO abilities (`group`,model,channel_id,enabled,priority,weight,tag) "
            f"SELECT {q(group)},{q(model)},id,1,priority,weight,tag FROM channels WHERE {route} "
            "ON DUPLICATE KEY UPDATE enabled=1,priority=VALUES(priority),weight=VALUES(weight),tag=VALUES(tag);"
            for group in GROUPS
        )
    statements.append("COMMIT;")
    permissions.mysql_exec("\n".join(statements))
    if permissions.seedance26_channel_state()[1] != "published":
        raise ValueError("正式渠道状态核对失败")
    profiles = permissions.model_lists()
    if not all(model in profiles["video"] for model in MODELS):
        raise ValueError("两个型号未同时进入视频模型权限列表")
    return {"state": "published", **permissions.sync_user_video_tokens(profiles)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--stage", action="store_true")
    actions.add_argument("--publish", nargs=2, metavar=("STANDARD_TASK", "FLASH_TASK"))
    actions.add_argument("--status", action="store_true")
    args = parser.parse_args()
    try:
        with open("/tmp/shenxiang-new-api-model-sync.lock", "a", encoding="utf-8") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.stage:
                key = getpass.getpass("兔子令牌：") if sys.stdin.isatty() else sys.stdin.readline(512).strip()
                result = stage(key)
            elif args.publish:
                result = publish(args.publish)
            else:
                channel, state = permissions.seedance26_channel_state()
                result = {"state": state, "channel_id": channel}
    except (InvalidOperation, OSError, RuntimeError, ValueError):
        print("Seedance 2.6 渠道操作失败，请检查渠道状态及验收流水。", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
