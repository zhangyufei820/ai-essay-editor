#!/usr/bin/env python3
from __future__ import annotations

import argparse
import concurrent.futures
import fcntl
import hashlib
import hmac
import json
import math
import os
import re
import statistics
import subprocess
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from codex_claude_routes import CODEX_AUTO_TOKEN_NAME, CODEX_CLAUDE_ROUTES, codex_claude_route_condition
from sync_app_model_permissions import CLAUDE_COMPLETION_CHANNELS, CLAUDE_VERIFIED_BACKUP_CHANNELS


MONITORED_CLAUDE_CHANNELS = {**CLAUDE_COMPLETION_CHANNELS, **CLAUDE_VERIFIED_BACKUP_CHANNELS}


ROOT = Path(os.environ.get("SHENXIANG_NEW_API_ROOT", "/opt/shenxiang-new-api"))
STATE_PATH = ROOT / "data" / "provider-monitor-state.json"
LOG_PATH = ROOT / "logs" / "provider-monitor.jsonl"
LOCK_PATH = ROOT / "data" / "provider-monitor.lock"
MODEL_SYNC_LOCK_PATH = Path("/tmp/shenxiang-new-api-model-sync.lock")

HTTP_TIMEOUT = float(os.environ.get("PROVIDER_MONITOR_HTTP_TIMEOUT", "35"))
SSE_LINE_MAX_BYTES = int(os.environ.get("PROVIDER_MONITOR_SSE_LINE_MAX_BYTES", str(1024 * 1024)))
MAX_WORKERS = int(os.environ.get("PROVIDER_MONITOR_MAX_WORKERS", "8"))
WINDOW_SIZE = int(os.environ.get("PROVIDER_MONITOR_WINDOW_SIZE", "24"))
WINDOW_MAX_AGE_SECONDS = int(os.environ.get("PROVIDER_MONITOR_WINDOW_MAX_AGE_SECONDS", "7200"))
FAIL_ERROR_RATE = float(os.environ.get("PROVIDER_MONITOR_FAIL_ERROR_RATE", "0.50"))
DEGRADE_ERROR_RATE = float(os.environ.get("PROVIDER_MONITOR_DEGRADE_ERROR_RATE", "0.25"))
P95_OPEN_MS = int(os.environ.get("PROVIDER_MONITOR_P95_OPEN_MS", "18000"))
P95_DEGRADE_MS = int(os.environ.get("PROVIDER_MONITOR_P95_DEGRADE_MS", "12000"))
CONSECUTIVE_FAILURES_TO_OPEN = int(os.environ.get("PROVIDER_MONITOR_CONSECUTIVE_FAILURES_TO_OPEN", "2"))
RECOVER_SUCCESS_STREAK = int(os.environ.get("PROVIDER_MONITOR_RECOVER_SUCCESS_STREAK", "2"))
RECOVER_COOLDOWN_SECONDS = int(os.environ.get("PROVIDER_MONITOR_RECOVER_COOLDOWN_SECONDS", "300"))
RECOVERING_RUNS = int(os.environ.get("PROVIDER_MONITOR_RECOVERING_RUNS", "2"))
REAL_REQUEST_LOOKBACK_SECONDS = int(os.environ.get("PROVIDER_MONITOR_REAL_REQUEST_LOOKBACK_SECONDS", "1800"))
REAL_REQUEST_LIMIT = int(os.environ.get("PROVIDER_MONITOR_REAL_REQUEST_LIMIT", "300"))
REAL_REQUEST_USE_TIME_DEGRADE_MS = int(os.environ.get("PROVIDER_MONITOR_REAL_REQUEST_USE_TIME_DEGRADE_MS", "60000"))
IMAGE_REAL_REQUEST_LOOKBACK_SECONDS = int(os.environ.get("PROVIDER_MONITOR_IMAGE_REAL_REQUEST_LOOKBACK_SECONDS", "86400"))
IMAGE_REAL_REQUEST_LIMIT = int(os.environ.get("PROVIDER_MONITOR_IMAGE_REAL_REQUEST_LIMIT", "500"))
IMAGE_REAL_REQUEST_P95_DEGRADE_MS = int(os.environ.get("PROVIDER_MONITOR_IMAGE_REAL_REQUEST_P95_DEGRADE_MS", "300000"))
IMAGE_REAL_REQUEST_P95_SEVERE_MS = int(os.environ.get("PROVIDER_MONITOR_IMAGE_REAL_REQUEST_P95_SEVERE_MS", "600000"))
IMAGE_LONG_TAIL_CHANNEL_IDS = os.environ.get("PROVIDER_MONITOR_IMAGE_LONG_TAIL_CHANNEL_IDS", "4,8,12,16")
DOCKER_LOG_TAIL_LINES = int(os.environ.get("PROVIDER_MONITOR_DOCKER_LOG_TAIL_LINES", "10000"))
GATEWAY_RESPONSES_BASE_URL = os.environ.get(
    "PROVIDER_MONITOR_GATEWAY_BASE_URL",
    "https://api.aiphui.top",
).rstrip("/")

REDACTED = "***redacted***"
ADMIN_SYSTEM_TOKEN_USER_ID = 1
ADMIN_CODEX_TOKEN_NAME = "星人 Codex 文本令牌"
MANAGED_CODEX_TOKEN_NAMES = (ADMIN_CODEX_TOKEN_NAME, CODEX_AUTO_TOKEN_NAME)
USER_CODEX_TOKEN_NAME_PREFIX = "星人Codex "
SENSITIVE_TEXT_PATTERNS = (
    re.compile(r"sk-[A-Za-z0-9][A-Za-z0-9_\-]{8,}"),
    re.compile(r"(?i)(authorization:\s*bearer\s+)[^\s\"']+"),
    re.compile(r"https?://[^\s\"'<>]+"),
)


@dataclass(frozen=True)
class TextFamily:
    name: str
    models: tuple[str, ...]
    channel_ids: tuple[int, ...]
    baseline_priorities: dict[int, int]
    allow_disable: bool = True
    standalone: bool = False
    request_format: str = "chat"
    expected_tags: dict[int, str] | None = None
    ability_group: str | None = None
    manage_model_abilities: bool = False
    manage_channel_status: bool = True
    managed_tag_priorities: tuple[tuple[str, int], ...] = ()
    managed_tag_fallback: tuple[tuple[str, int, int], ...] = ()
    probe_models_by_tag: dict[str, tuple[str, ...]] | None = None
    request_formats_by_channel: dict[int, str] | None = None
    request_formats_by_tag: dict[str, str] | None = None
    optional_managed_tags: tuple[str, ...] = ()


TEXT_FAMILIES = (
    TextFamily(
        name="openai_text",
        models=("gpt-5.4", "gpt-5.4-mini"),
        channel_ids=(2, 14),
        baseline_priorities={2: 40, 14: 30},
    ),
    TextFamily(
        name="discount_text",
        optional_managed_tags=("xingren-discount-text-wangwang-codex",),
        models=("gpt-5.4-mini", "gpt-5.6-sol", "gpt-5.6-terra"),
        channel_ids=(),
        baseline_priorities={},
        allow_disable=False,
        standalone=True,
        request_format="responses",
        ability_group="discount",
        manage_model_abilities=True,
        managed_tag_priorities=(
            ("xingren-discount-text-wangwang-codex", 50),
            ("xingren-discount-text-wangwang", 40),
            ("xingren-discount-text-aihub", 30),
            ("xingren-discount-text-pdhlzy", 20),
            ("xingren-discount-text-geek2api", 10),
        ),
        managed_tag_fallback=(
            ("xingren-discount-text-aihub", 28, 30),
            ("xingren-discount-text-pdhlzy", 42, 20),
            ("xingren-discount-text-geek2api", 68, 10),
        ),
        request_formats_by_tag={
            # This legacy identity fronts the tkfora route. It only accepts
            # Chat Completions even though the public endpoint is Responses.
            "xingren-discount-text-pdhlzy": "chat",
        },
    ),
    TextFamily(
        name="plus_text",
        optional_managed_tags=("xingren-plus-text-aihub-codex", "xingren-plus-text-wangwang-fallback"),
        models=(
            "gpt-5.4",
            "gpt-5.4-mini",
            "gpt-5.6-sol",
            "gpt-5.6-terra",
            "codex-auto-review",
        ),
        channel_ids=(),
        baseline_priorities={},
        allow_disable=False,
        standalone=True,
        request_format="responses",
        ability_group="plus",
        manage_model_abilities=True,
        managed_tag_priorities=(
            ("xingren-plus-text-aihub-codex", 25),
            ("xingren-plus-text-wangwang-fallback", 35),
            ("xingren-plus-text-aihub", 30),
            ("xingren-plus-text-pdhlzy", 20),
            ("xingren-plus-text-wangwang", 10),
        ),
    ),
    TextFamily(
        name="default_codex_text",
        optional_managed_tags=("xingren-default-text-wangwang-codex", "xingren-default-text-aihub-codex", "xingren-default-text-wangwang-fallback"),
        models=("gpt-5.4-mini", "gpt-5.6-sol", "gpt-5.6-terra"),
        channel_ids=(), baseline_priorities={}, allow_disable=False, standalone=True,
        request_format="responses", ability_group="default", manage_model_abilities=True,
        managed_tag_priorities=(
            ("xingren-default-text-wangwang-codex", 100),
            ("xingren-default-text-wangwang-fallback", 95),
            ("xingren-default-text-aihub-codex", 80),
        ),
    ),
    TextFamily(
        name="claude_kiro_text",
        models=(
            "claude-fable-5",
            "claude-opus-4-6",
            "claude-opus-4-7",
            "claude-opus-4-8",
            "claude-sonnet-4-5-20250929",
            "claude-sonnet-4-6",
            "claude-sonnet-5",
        ),
        channel_ids=(50, 46),
        baseline_priorities={50: 20, 46: 10},
        standalone=True,
        expected_tags={
            50: "kiro-primary-20260724",
            46: "xingren-claude-pdhlzy-kiro",
        },
    ),
    TextFamily(
        name="claude_kiro_stable_text",
        models=(
            "claude-fable-5",
            "claude-haiku-4-5-20251001",
            "claude-opus-4-5-20251101",
            "claude-opus-4-6",
            "claude-opus-4-7",
            "claude-opus-4-8",
            "claude-sonnet-4-5-20250929",
            "claude-sonnet-4-6",
            "claude-sonnet-5",
        ),
        channel_ids=(51, 47, 9),
        baseline_priorities={51: 30, 47: 20, 9: 10},
        standalone=True,
        expected_tags={
            51: "kiro-stable-primary-20260724",
            47: "xingren-claude-pdhlzy-kiro-stable",
            9: "xingren-claude-moonapix-fallback",
        },
    ),
    TextFamily(
        name="claude_opus5_kiro_stable_text",
        models=("claude-opus-5",),
        manage_channel_status=False,
        channel_ids=(47,),
        baseline_priorities={47: 30},
        standalone=True,
        expected_tags={47: "xingren-claude-pdhlzy-kiro-stable"},
    ),
    TextFamily(
        name="claude_completion_text",
        models=tuple(dict.fromkeys(model for _, model, _ in MONITORED_CLAUDE_CHANNELS.values())),
        channel_ids=(),
        baseline_priorities={},
        standalone=True,
        manage_channel_status=False,
        managed_tag_priorities=tuple(
            (tag, priority) for tag, (_, _, priority) in MONITORED_CLAUDE_CHANNELS.items()
        ),
        optional_managed_tags=tuple(MONITORED_CLAUDE_CHANNELS),
        request_formats_by_tag={route.channel_tag: route.protocol for route in CODEX_CLAUDE_ROUTES
                                if route.channel_tag in MONITORED_CLAUDE_CHANNELS},
        probe_models_by_tag={tag: (model,) for tag, (_, model, _) in MONITORED_CLAUDE_CHANNELS.items()},
    ),
    TextFamily(
        name="claude_ccmax_terminal_text",
        models=(
            "claude-fable-5",
            "claude-haiku-4-5-20251001",
            "claude-opus-4-6",
            "claude-opus-4-7",
            "claude-opus-4-8",
            "claude-sonnet-4-6",
            "claude-sonnet-5",
        ),
        channel_ids=(48,),
        baseline_priorities={48: 30},
        standalone=True,
        request_format="messages",
        expected_tags={48: "xingren-claude-pdhlzy-ccmax-terminal"},
    ),
    TextFamily(
        name="claude_external_text",
        models=(
            "claude-fable-5",
            "claude-haiku-4-5-20251001",
            "claude-opus-4-6",
            "claude-opus-4-7",
            "claude-opus-4-8",
            "claude-sonnet-4-6",
            "claude-sonnet-5",
        ),
        channel_ids=(49,),
        baseline_priorities={49: 40},
        standalone=True,
        request_format="messages",
        expected_tags={49: "xingren-claude-pdhlzy-claude-external"},
    ),
)


IMAGE2_PRIMARY = {
    "name": "image2_primary",
    "channel_id": 4,
    "fallback_channel_id": 8,
    "model": "gpt-image-2-4K",
    "status_code": 524,
    "lookback_seconds": 1800,
    "disable_threshold": 2,
    "recover_cooldown_seconds": 1800,
}

IMAGE_LONG_TAIL = {
    "name": "image2_long_tail_real_p95",
    "model": "gpt-image-2-4K",
}


def now_ts() -> int:
    return int(time.time())


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def load_dotenv(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for raw_line in path.read_text().splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")
    return env


def docker_mysql(args: list[str], env: dict[str, str], *, input_text: str | None = None, capture: bool = True) -> str:
    cmd = [
        "docker",
        "exec",
        "-i",
        "-e",
        f"MYSQL_PWD={env['MYSQL_ROOT_PASSWORD']}",
        "shenxiang-new-api-mysql",
        "mysql",
        "--default-character-set=utf8mb4",
        "-uroot",
        env["MYSQL_DATABASE"],
    ] + args
    kwargs: dict[str, Any] = {"text": True, "encoding": "utf-8", "errors": "replace"}
    if capture:
        kwargs["stdout"] = subprocess.PIPE
        kwargs["stderr"] = subprocess.PIPE
    if input_text is not None:
        kwargs["input"] = input_text
    result = subprocess.run(cmd, **kwargs)
    if result.returncode != 0:
        stderr = (result.stderr or "").strip()
        raise RuntimeError(f"mysql command failed: {stderr}")
    return result.stdout if capture else ""


def mysql_json(query: str, env: dict[str, str]) -> list[dict[str, Any]]:
    out = docker_mysql(["--batch", "--raw", "--skip-column-names", "-e", query], env)
    rows: list[dict[str, Any]] = []
    for line in out.splitlines():
        if line.strip():
            rows.append(json.loads(line))
    return rows


def shell_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def split_csv(value: str) -> list[str]:
    items: list[str] = []
    seen: set[str] = set()
    for raw_item in str(value or "").split(","):
        item = raw_item.strip()
        if not item or item in seen:
            continue
        seen.add(item)
        items.append(item)
    return items


def load_routable_models_by_group(env: dict[str, str]) -> dict[str, set[str]]:
    rows = mysql_json(
        "SELECT JSON_OBJECT("
        "'group_name', ability.`group`, 'model', ability.model"
        ") FROM abilities AS ability "
        "JOIN channels AS channel ON channel.id = ability.channel_id "
        "JOIN models AS public_model ON public_model.model_name = ability.model "
        "AND public_model.deleted_at IS NULL AND public_model.status = 1 "
        "WHERE ability.enabled = 1 AND channel.status = 1",
        env,
    )
    routable: dict[str, set[str]] = {}
    for row in rows:
        group = str(row.get("group_name") or "").strip()
        model = str(row.get("model") or "").strip()
        if group and model:
            routable.setdefault(group, set()).add(model)
    return routable


def load_active_codex_claude_models(env: dict[str, str]) -> set[str]:
    rows = mysql_json(
        "SELECT DISTINCT JSON_OBJECT('model', ability.model) FROM abilities AS ability "
        "JOIN channels AS channel ON channel.id = ability.channel_id "
        "JOIN models AS public_model ON public_model.model_name = ability.model "
        "AND public_model.deleted_at IS NULL AND public_model.status = 1 "
        "WHERE ability.enabled = 1 AND channel.status = 1 AND "
        + codex_claude_route_condition(),
        env,
    )
    return {row["model"] for row in rows}


def load_managed_codex_tokens(env: dict[str, str]) -> list[dict[str, Any]]:
    names = ",".join(shell_quote(name) for name in MANAGED_CODEX_TOKEN_NAMES)
    return mysql_json(
        "SELECT JSON_OBJECT("
        "'token_id', id, 'token_name', name, 'api_key', `key`, 'group_name', COALESCE(`group`, ''), "
        "'model_limits', COALESCE(model_limits, '')"
        ") FROM tokens WHERE deleted_at IS NULL AND status = 1 "
        "AND model_limits_enabled = 1 AND (name IN ("
        + names
        + ") OR name LIKE "
        + shell_quote(USER_CODEX_TOKEN_NAME_PREFIX + "%")
        + ") ORDER BY id",
        env,
    )


def token_cache_key(api_key: str, env: dict[str, str]) -> str:
    secret = str(env.get("CRYPTO_SECRET") or "")
    if not secret:
        raise RuntimeError("CRYPTO_SECRET is required to invalidate token cache")
    digest = hmac.new(secret.encode("utf-8"), api_key.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"token:{digest}"


def delete_token_caches(api_keys: list[str], env: dict[str, str]) -> int:
    unique_api_keys = list(dict.fromkeys(key.strip() for key in api_keys if key.strip()))
    if not unique_api_keys:
        return 0
    password = str(env.get("REDIS_PASSWORD") or "")
    if not password:
        raise RuntimeError("REDIS_PASSWORD is required to invalidate token cache")
    redis_container = str(env.get("REDIS_CONTAINER") or "shenxiang-new-api-redis")
    process_env = os.environ.copy()
    process_env["REDISCLI_AUTH"] = password
    payload = "".join(f"DEL {token_cache_key(api_key, env)}\n" for api_key in unique_api_keys)
    subprocess.run(
        ["docker", "exec", "-i", "-e", "REDISCLI_AUTH", redis_container, "redis-cli", "--pipe"],
        input=payload.encode("utf-8"),
        env=process_env,
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return len(unique_api_keys)


def reconcile_managed_codex_token_routes(
    env: dict[str, str],
    state: dict[str, Any],
    dry_run: bool,
) -> dict[str, Any]:
    routable_by_group = load_routable_models_by_group(env)
    tokens = load_managed_codex_tokens(env)
    codex_claude_models = (
        load_active_codex_claude_models(env)
        if any(token.get("token_name") == CODEX_AUTO_TOKEN_NAME for token in tokens)
        else set()
    )
    token_state = state.setdefault("managed_token_routes", {})
    pending_cache_ids = {
        int(token_id)
        for token_id in state.get("managed_token_cache_pending", [])
        if str(token_id).isdigit()
    }
    active_token_ids: set[int] = set()
    plans: list[dict[str, Any]] = []
    tokens_without_routes = 0
    suppressed_count = 0
    restored_count = 0

    for token in tokens:
        token_id = int(token.get("token_id") or 0)
        api_key = str(token.get("api_key") or "").strip()
        raw_limits = str(token.get("model_limits") or "")
        if token_id <= 0 or not api_key:
            raise RuntimeError("managed Codex token is missing identity or key")
        active_token_ids.add(token_id)
        current_models = split_csv(raw_limits)
        group_names = split_csv(str(token.get("group_name") or "")) or ["default"]
        routable = set().union(*(routable_by_group.get(group, set()) for group in group_names))

        if token.get("token_name") == CODEX_AUTO_TOKEN_NAME:
            routable = {model for model in routable if not model.startswith("claude-")}
            routable.update(codex_claude_models)

        previous = token_state.get(str(token_id))
        previous_suppressed: list[str] = []
        if isinstance(previous, dict) and previous.get("last_applied_limits") == raw_limits:
            previous_suppressed = split_csv(",".join(previous.get("suppressed_models") or []))
        desired_models = list(dict.fromkeys([*current_models, *previous_suppressed]))
        next_models = [model for model in desired_models if model in routable]
        suppressed_models = [model for model in desired_models if model not in routable]
        if not next_models:
            tokens_without_routes += 1
            continue

        next_limits = ",".join(next_models)
        suppressed_count += len(suppressed_models)
        restored_count += sum(1 for model in previous_suppressed if model in next_models)
        plans.append(
            {
                "token_id": token_id,
                "api_key": api_key,
                "raw_limits": raw_limits,
                "next_limits": next_limits,
                "suppressed_models": suppressed_models,
            }
        )

    updates = [plan for plan in plans if plan["raw_limits"] != plan["next_limits"]]
    cache_entries_deleted = 0
    cache_error = ""
    if not dry_run:
        if updates:
            statements = ["START TRANSACTION;"]
            for plan in updates:
                statements.append(
                    "UPDATE tokens SET model_limits = "
                    + shell_quote(plan["next_limits"])
                    + " WHERE id = "
                    + str(plan["token_id"])
                    + " AND deleted_at IS NULL AND status = 1 AND model_limits_enabled = 1 "
                    + "AND BINARY COALESCE(model_limits, '') = BINARY "
                    + shell_quote(plan["raw_limits"])
                    + ";"
                )
                pending_cache_ids.add(plan["token_id"])
            statements.append("COMMIT;")
            execute_sql(env, "\n".join(statements), False)

        for plan in plans:
            token_id = plan["token_id"]
            if plan["suppressed_models"]:
                token_state[str(token_id)] = {
                    "last_applied_limits": plan["next_limits"],
                    "suppressed_models": plan["suppressed_models"],
                }
            else:
                token_state.pop(str(token_id), None)
        for token_id in list(token_state):
            if str(token_id).isdigit() and int(token_id) not in active_token_ids:
                token_state.pop(token_id, None)
        pending_cache_ids.intersection_update(active_token_ids)

        pending_plans = [plan for plan in plans if plan["token_id"] in pending_cache_ids]
        pending_keys = [str(plan["api_key"]) for plan in pending_plans]
        if len(pending_plans) != len(pending_cache_ids):
            cache_error = "managed Codex token cache retry is missing an active route plan"
        elif pending_keys:
            try:
                cache_entries_deleted = delete_token_caches(pending_keys, env)
                pending_cache_ids.difference_update(plan["token_id"] for plan in pending_plans)
            except Exception as exc:
                cache_error = redact_text(str(exc))[:300]
        state["managed_token_cache_pending"] = sorted(pending_cache_ids)

    ok = tokens_without_routes == 0 and (dry_run or not cache_error)
    event = {
        "ts": now_iso(),
        "event": "managed_codex_token_routes",
        "ok": ok,
        "dry_run": dry_run,
        "tokens_checked": len(tokens),
        "tokens_updated": len(updates),
        "models_suppressed": suppressed_count,
        "models_restored": restored_count,
        "tokens_without_routes": tokens_without_routes,
        "cache_entries_deleted": cache_entries_deleted,
        "cache_pending": len(pending_cache_ids),
    }
    if cache_error:
        event["cache_error"] = cache_error
    write_event(event)
    return event


def parse_int_list(value: str) -> list[int]:
    ids: list[int] = []
    seen: set[int] = set()
    for part in re.split(r"[\s,;]+", value or ""):
        item = part.strip()
        if not item:
            continue
        try:
            channel_id = int(item)
        except ValueError:
            continue
        if channel_id <= 0 or channel_id in seen:
            continue
        ids.append(channel_id)
        seen.add(channel_id)
    return ids


def redact_text(value: str) -> str:
    text = str(value or "")
    for pattern in SENSITIVE_TEXT_PATTERNS:
        text = pattern.sub(lambda m: (m.group(1) + REDACTED) if m.lastindex else REDACTED, text)
    return text


def sanitize_for_event(value: Any) -> Any:
    if isinstance(value, dict):
        safe: dict[str, Any] = {}
        for key, item in value.items():
            key_text = str(key)
            if key_text in {"key", "base_url", "preview", "url", "other_info"}:
                safe[key_text] = REDACTED
            elif key_text == "provider":
                safe[key_text] = REDACTED
            elif key_text == "providers" and isinstance(item, dict):
                safe[key_text] = {
                    f"provider_{index + 1}": sanitize_for_event(provider_state)
                    for index, provider_state in enumerate(item.values())
                }
            elif key_text in {"error", "reason", "msg"} and isinstance(item, str):
                safe[key_text] = redact_text(item)[:300]
            else:
                safe[key_text] = sanitize_for_event(item)
        return safe
    if isinstance(value, list):
        return [sanitize_for_event(item) for item in value]
    if isinstance(value, str):
        return redact_text(value)
    return value


def write_event(event: dict[str, Any]) -> None:
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    with LOG_PATH.open("a") as fp:
        fp.write(json.dumps(sanitize_for_event(event), ensure_ascii=False, separators=(",", ":")) + "\n")


def load_state(*, repair: bool = True) -> dict[str, Any]:
    if not STATE_PATH.exists():
        return {"version": 2, "routes": {}, "channels": {}, "providers": {}}
    try:
        state = json.loads(STATE_PATH.read_text())
    except Exception:
        if repair:
            backup = STATE_PATH.with_suffix(f".corrupt.{now_ts()}.json")
            STATE_PATH.rename(backup)
        return {"version": 2, "routes": {}, "channels": {}, "providers": {}}
    state.setdefault("version", 2)
    state.setdefault("routes", {})
    state.setdefault("channels", {})
    state.setdefault("providers", {})
    return state


def save_state(state: dict[str, Any]) -> None:
    tmp = STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    os.chmod(tmp, 0o600)
    tmp.replace(STATE_PATH)


def load_channels(env: dict[str, str], channel_ids: list[int]) -> dict[int, dict[str, Any]]:
    ids = ",".join(str(int(channel_id)) for channel_id in sorted(set(channel_ids)))
    select = f"""
SELECT JSON_OBJECT(
  'id', id,
  'name', name,
  'base_url', base_url,
  'type', type,
  'models', models,
  'model_mapping', model_mapping,
  'group', `group`,
  'status', status,
  'priority', priority,
  'weight', weight,
  'tag', tag,
  'other_info', other_info,
  'key', `key`
)
FROM channels
WHERE id IN ({ids})
"""
    rows = mysql_json(select, env)
    return {int(row["id"]): row for row in rows}


def resolve_dynamic_text_families(
    env: dict[str, str],
    families: tuple[TextFamily, ...],
) -> tuple[TextFamily, ...]:
    tags = tuple(
        tag
        for family in families
        for tag, _priority in family.managed_tag_priorities
    )
    if not tags:
        return families
    rows = mysql_json(
        "SELECT JSON_OBJECT('id', id, 'tag', tag) FROM channels WHERE tag IN ("
        + ",".join(shell_quote(tag) for tag in tags)
        + ") ORDER BY id",
        env,
    )
    channel_ids_by_tag: dict[str, list[int]] = {}
    for row in rows:
        tag = str(row.get("tag") or "")
        if tag in tags:
            channel_ids_by_tag.setdefault(tag, []).append(int(row["id"]))

    resolved: list[TextFamily] = []
    for family in families:
        # New repair routes are adopted when explicitly provisioned. Their
        # absence before a migration must not stop unrelated monitoring.
        family = replace(family, managed_tag_priorities=tuple(
            (tag, priority) for tag, priority in family.managed_tag_priorities
            if tag not in family.optional_managed_tags or tag in channel_ids_by_tag
        ))
        if not family.managed_tag_priorities:
            resolved.append(family)
            continue
        missing = [
            tag
            for tag, _priority in family.managed_tag_priorities
            if tag not in channel_ids_by_tag
        ]
        duplicates = [
            tag
            for tag, _priority in family.managed_tag_priorities
            if len(channel_ids_by_tag.get(tag, ())) > 1
        ]
        if missing or duplicates:
            if (
                family.managed_tag_fallback
                and not duplicates
                and missing == [family.managed_tag_priorities[0][0]]
            ):
                fallback_ids = tuple(channel_id for _tag, channel_id, _priority in family.managed_tag_fallback)
                resolved.append(
                    replace(
                        family,
                        channel_ids=fallback_ids,
                        baseline_priorities={
                            channel_id: priority
                            for _tag, channel_id, priority in family.managed_tag_fallback
                        },
                        expected_tags={
                            channel_id: tag
                            for tag, channel_id, _priority in family.managed_tag_fallback
                        },
                    )
                )
                continue
            details = []
            if missing:
                details.append("missing tags: " + ",".join(missing))
            if duplicates:
                details.append("duplicate tags: " + ",".join(duplicates))
            raise RuntimeError(f"{family.name} managed channel resolution failed; " + "; ".join(details))
        tag_ids = {
            tag: channel_ids_by_tag[tag][0]
            for tag, _priority in family.managed_tag_priorities
        }
        channel_ids = tuple(tag_ids[tag] for tag, _priority in family.managed_tag_priorities)
        resolved.append(
            replace(
                family,
                channel_ids=channel_ids,
                baseline_priorities={
                    tag_ids[tag]: priority
                    for tag, priority in family.managed_tag_priorities
                },
                expected_tags={
                    tag_ids[tag]: tag
                    for tag, _priority in family.managed_tag_priorities
                },
            )
        )
    return tuple(resolved)


def redact_channel(channel: dict[str, Any]) -> dict[str, Any]:
    safe = dict(channel)
    if "key" in safe:
        safe["key"] = REDACTED
    if "base_url" in safe:
        safe["base_url"] = REDACTED
    if "name" in safe:
        safe["name"] = REDACTED
    return safe


def split_models(channel: dict[str, Any]) -> set[str]:
    return {part.strip() for part in str(channel.get("models") or "").split(",") if part.strip()}


def probe_models_for_channel(family: TextFamily, channel_id: int) -> tuple[str, ...]:
    expected_tag = (family.expected_tags or {}).get(channel_id)
    overrides = family.probe_models_by_tag or {}
    if expected_tag in overrides:
        return overrides[expected_tag]
    return family.models


def parse_model_mapping(channel: dict[str, Any]) -> dict[str, str]:
    raw_mapping = str(channel.get("model_mapping") or "").strip()
    if not raw_mapping:
        return {}
    try:
        parsed = json.loads(raw_mapping)
    except json.JSONDecodeError:
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {
        str(public_model): str(upstream_model)
        for public_model, upstream_model in parsed.items()
        if isinstance(public_model, str)
        and isinstance(upstream_model, str)
        and public_model.strip()
        and upstream_model.strip()
    }


def load_abilities(
    env: dict[str, str],
    channel_ids: tuple[int, ...],
    group: str,
) -> dict[tuple[int, str], dict[str, Any]]:
    if not channel_ids or not group:
        return {}
    ids = ",".join(str(int(channel_id)) for channel_id in sorted(set(channel_ids)))
    select = f"""
SELECT JSON_OBJECT(
  'channel_id', channel_id,
  'group_name', `group`,
  'model', model,
  'enabled', enabled,
  'priority', priority,
  'weight', weight,
  'tag', tag
)
FROM abilities
WHERE channel_id IN ({ids})
  AND `group` = {shell_quote(group)}
"""
    rows = mysql_json(select, env)
    return {
        (int(row["channel_id"]), str(row["model"])): row
        for row in rows
        if row.get("channel_id") is not None and row.get("model")
    }


def first_key(raw_key: str) -> str:
    key = (raw_key or "").strip()
    if not key:
        return ""
    if key.startswith("["):
        try:
            parsed = json.loads(key)
            if isinstance(parsed, list) and parsed:
                item = parsed[0]
                if isinstance(item, str):
                    return item.strip().strip('"')
                return json.dumps(item, ensure_ascii=False)
        except Exception:
            pass
    return key.splitlines()[0].strip()


def classify_http_error(status: int) -> str:
    if status in {401, 403}:
        return "auth_error"
    if status == 402:
        return "quota_error"
    if status == 408:
        return "timeout"
    if status == 429:
        return "rate_limited"
    if status in {499, 524}:
        return "stream_timeout"
    if 500 <= status <= 599:
        return "upstream_5xx"
    return "http_error"


def classify_exception(exc: Exception) -> str:
    name = exc.__class__.__name__.lower()
    if "timeout" in name:
        return "timeout"
    if "ssl" in name:
        return "tls_error"
    if "connection" in name or "url" in name:
        return "network_error"
    return "probe_error"


def request_chat(base_url: str, api_key: str, model: str) -> dict[str, Any]:
    normalized_base = base_url.rstrip("/")
    if normalized_base.endswith("/v1"):
        url = normalized_base + "/chat/completions"
    else:
        url = normalized_base + "/v1/chat/completions"
    body = json.dumps(
        {
            "model": model,
            "messages": [{"role": "user", "content": "Reply with OK only."}],
            "stream": True,
            "max_tokens": 4,
            "temperature": 0,
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "User-Agent": "shenxiang-new-api-latency-canary/2.0",
        },
        method="POST",
    )
    start = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            status = resp.getcode()
            first_ms: int | None = None
            saw_output = False
            completed = False
            deadline = time.monotonic() + HTTP_TIMEOUT
            while time.monotonic() < deadline:
                line = resp.readline(SSE_LINE_MAX_BYTES + 1)
                if not line:
                    break
                if len(line) > SSE_LINE_MAX_BYTES:
                    return {
                        "ok": False,
                        "status": status,
                        "first_token_ms": int((time.monotonic() - start) * 1000),
                        "reason": "response_event_too_large",
                    }
                text = line.decode("utf-8", "replace").strip()
                if not text.startswith("data:"):
                    continue
                payload = text[5:].strip()
                if payload == "[DONE]":
                    completed = saw_output
                    break
                try:
                    event = json.loads(payload)
                except json.JSONDecodeError:
                    continue
                if not isinstance(event, dict):
                    continue
                choices = event.get("choices")
                if not isinstance(choices, list):
                    continue
                for choice in choices:
                    if not isinstance(choice, dict):
                        continue
                    delta = choice.get("delta")
                    if not isinstance(delta, dict):
                        continue
                    content = delta.get("content")
                    tool_calls = delta.get("tool_calls")
                    if (isinstance(content, str) and content) or (isinstance(tool_calls, list) and tool_calls):
                        saw_output = True
                        if first_ms is None:
                            first_ms = int((time.monotonic() - start) * 1000)
            if first_ms is None:
                first_ms = int((time.monotonic() - start) * 1000)
            ok = 200 <= status < 300 and completed and saw_output
            return {
                "ok": bool(ok),
                "status": status,
                "first_token_ms": first_ms,
                "reason": "ok" if ok else "chat_not_completed",
            }
    except urllib.error.HTTPError as exc:
        _ = exc.read(512)
        return {
            "ok": False,
            "status": exc.code,
            "first_token_ms": int((time.monotonic() - start) * 1000),
            "reason": classify_http_error(exc.code),
        }
    except Exception as exc:
        return {
            "ok": False,
            "status": 0,
            "first_token_ms": int((time.monotonic() - start) * 1000),
            "reason": classify_exception(exc),
        }


def request_messages(base_url: str, api_key: str, model: str) -> dict[str, Any]:
    normalized_base = base_url.rstrip("/")
    if normalized_base.endswith("/v1"):
        url = normalized_base + "/messages"
    else:
        url = normalized_base + "/v1/messages"
    body = json.dumps(
        {
            "model": model,
            "messages": [{"role": "user", "content": "Reply with OK only."}],
            "stream": True,
            "max_tokens": 4,
            "temperature": 0,
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "User-Agent": "shenxiang-new-api-latency-canary/2.0",
        },
        method="POST",
    )
    start = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            status = resp.getcode()
            first_ms: int | None = None
            completed = False
            deadline = time.monotonic() + HTTP_TIMEOUT
            while time.monotonic() < deadline:
                line = resp.readline(SSE_LINE_MAX_BYTES + 1)
                if not line or len(line) > SSE_LINE_MAX_BYTES:
                    break
                text = line.decode("utf-8", "replace").strip()
                if not text.startswith("data:"):
                    continue
                try:
                    event = json.loads(text[5:].strip())
                except json.JSONDecodeError:
                    continue
                if not isinstance(event, dict):
                    continue
                event_type = event.get("type")
                if event_type == "error":
                    break
                if event_type == "message_stop":
                    completed = True
                    break
                delta = event.get("delta")
                block = event.get("content_block")
                if event_type == "content_block_delta" and isinstance(delta, dict):
                    visible = delta.get("text") if delta.get("type") == "text_delta" else None
                    if isinstance(visible, str) and visible.strip() and first_ms is None:
                        first_ms = int((time.monotonic() - start) * 1000)
                elif event_type == "content_block_start" and isinstance(block, dict):
                    if block.get("type") == "tool_use" and block.get("name") and first_ms is None:
                        first_ms = int((time.monotonic() - start) * 1000)
            ok = 200 <= status < 300 and completed and first_ms is not None
            return {
                "ok": ok,
                "status": status,
                "first_token_ms": first_ms if first_ms is not None else int((time.monotonic() - start) * 1000),
                "reason": "ok" if ok else "messages_not_completed",
            }
    except urllib.error.HTTPError as exc:
        _ = exc.read(512)
        return {
            "ok": False,
            "status": exc.code,
            "first_token_ms": int((time.monotonic() - start) * 1000),
            "reason": classify_http_error(exc.code),
        }
    except Exception as exc:
        return {
            "ok": False,
            "status": 0,
            "first_token_ms": int((time.monotonic() - start) * 1000),
            "reason": classify_exception(exc),
        }


def request_responses(base_url: str, api_key: str, model: str) -> dict[str, Any]:
    normalized_base = base_url.rstrip("/")
    url = normalized_base + "/responses" if normalized_base.endswith("/v1") else normalized_base + "/v1/responses"
    body = json.dumps(
        {
            "model": model,
            "instructions": "Reply exactly OK.",
            "input": [{"role": "user", "content": [{"type": "input_text", "text": "OK?"}]}],
            "stream": True,
            "store": False,
            "max_output_tokens": 256,
            "reasoning": {"effort": "low"},
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "User-Agent": "codex_cli_rs/0.114.0",
        },
        method="POST",
    )
    start = time.monotonic()
    first_ms: int | None = None
    saw_output = False
    completed = False
    failed = False
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            status = resp.getcode()
            deadline = time.monotonic() + HTTP_TIMEOUT
            while time.monotonic() < deadline:
                line = resp.readline(SSE_LINE_MAX_BYTES + 1)
                if not line:
                    break
                if len(line) > SSE_LINE_MAX_BYTES:
                    return {
                        "ok": False,
                        "status": status,
                        "first_token_ms": int((time.monotonic() - start) * 1000),
                        "reason": "response_event_too_large",
                    }
                text = line.decode("utf-8", "replace").strip()
                if not text.startswith("data:"):
                    continue
                payload = text[5:].strip()
                if payload == "[DONE]":
                    completed = saw_output and not failed
                    break
                try:
                    event = json.loads(payload)
                except json.JSONDecodeError:
                    continue
                if not isinstance(event, dict):
                    continue
                event_type = str(event.get("type") or "")
                delta = event.get("delta")
                item = event.get("item") if isinstance(event.get("item"), dict) else {}
                if (
                    event_type == "response.output_text.delta"
                    and isinstance(delta, str)
                    and delta
                ) or (
                    event_type == "response.function_call_arguments.delta"
                    and isinstance(delta, str)
                    and delta
                ) or item.get("type") in {"function_call", "custom_tool_call"}:
                    saw_output = True
                    if first_ms is None:
                        first_ms = int((time.monotonic() - start) * 1000)
                response = event.get("response") if isinstance(event.get("response"), dict) else {}
                response_status = str(response.get("status") or event.get("status") or "")
                if event_type == "response.completed" or response_status == "completed":
                    completed = True
                    break
                if event_type in {"error", "response.error", "response.failed", "response.incomplete"} or response_status in {
                    "failed",
                    "incomplete",
                    "cancelled",
                }:
                    failed = True
                    break
            if first_ms is None:
                first_ms = int((time.monotonic() - start) * 1000)
            ok = 200 <= status < 300 and completed and saw_output and not failed
            return {
                "ok": bool(ok),
                "status": status,
                "first_token_ms": first_ms,
                "reason": "ok" if ok else "response_not_completed",
            }
    except urllib.error.HTTPError as exc:
        _ = exc.read(512)
        return {
            "ok": False,
            "status": exc.code,
            "first_token_ms": int((time.monotonic() - start) * 1000),
            "reason": classify_http_error(exc.code),
        }
    except Exception as exc:
        return {
            "ok": False,
            "status": 0,
            "first_token_ms": int((time.monotonic() - start) * 1000),
            "reason": classify_exception(exc),
        }


def percentile(values: list[int], pct: float) -> int | None:
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    pos = (len(ordered) - 1) * pct
    low = math.floor(pos)
    high = math.ceil(pos)
    if low == high:
        return ordered[int(pos)]
    return int(ordered[low] * (high - pos) + ordered[high] * (pos - low))


def consecutive_failures(samples: list[dict[str, Any]]) -> int:
    count = 0
    for sample in reversed(samples):
        if sample.get("ok"):
            break
        count += 1
    return count


def consecutive_successes(samples: list[dict[str, Any]]) -> int:
    count = 0
    for sample in reversed(samples):
        if not sample.get("ok"):
            break
        count += 1
    return count


def append_sample(state: dict[str, Any], family: str, model: str, channel_id: int, result: dict[str, Any]) -> dict[str, Any]:
    key = f"{family}:{model}:{channel_id}"
    route = state.setdefault("routes", {}).setdefault(key, {"samples": []})
    samples = route.setdefault("samples", [])
    sample = {
        "ts": int(result.get("ts") or now_ts()),
        "ok": bool(result.get("ok")),
        "status": int(result.get("status") or 0),
        "first_token_ms": int(result.get("first_token_ms") or 0),
        "reason": str(result.get("reason") or "unknown")[:80],
        "source": str(result.get("source") or "canary")[:40],
    }
    if result.get("use_time_ms") is not None:
        sample["use_time_ms"] = int(result.get("use_time_ms") or 0)
    if result.get("log_id") is not None:
        sample["log_id"] = int(result.get("log_id") or 0)
    samples.append(sample)
    cutoff = now_ts() - WINDOW_MAX_AGE_SECONDS
    route["samples"] = [sample for sample in samples if int(sample.get("ts") or 0) >= cutoff][-WINDOW_SIZE:]
    return route


def summarize_route(route: dict[str, Any]) -> dict[str, Any]:
    samples = list(route.get("samples") or [])
    total = len(samples)
    ok_samples = [sample for sample in samples if sample.get("ok")]
    ok_latencies = [int(sample.get("first_token_ms") or 0) for sample in ok_samples]
    use_times = [int(sample.get("use_time_ms") or 0) for sample in ok_samples if int(sample.get("use_time_ms") or 0) > 0]
    failures = total - len(ok_samples)
    error_rate = failures / total if total else 1.0
    p50 = percentile(ok_latencies, 0.50)
    p95 = percentile(ok_latencies, 0.95)
    use_time_p95 = percentile(use_times, 0.95)
    last = samples[-1] if samples else {}
    fail_streak = consecutive_failures(samples)
    success_streak = consecutive_successes(samples)
    hard_error = int(last.get("status") or 0) in {401, 402, 403}
    slow_real_request = use_time_p95 is not None and use_time_p95 >= REAL_REQUEST_USE_TIME_DEGRADE_MS
    state_name = "healthy"
    if total >= 2 and (hard_error or fail_streak >= CONSECUTIVE_FAILURES_TO_OPEN):
        state_name = "open"
    elif total >= 3 and (error_rate >= FAIL_ERROR_RATE or (p95 is not None and p95 >= P95_OPEN_MS)):
        state_name = "open"
    elif total >= 2 and (error_rate >= DEGRADE_ERROR_RATE or (p95 is not None and p95 >= P95_DEGRADE_MS) or slow_real_request):
        state_name = "degraded"
    return {
        "samples": total,
        "real_samples": sum(1 for sample in samples if sample.get("source") == "real_request"),
        "successes": len(ok_samples),
        "failures": failures,
        "error_rate": round(error_rate, 4),
        "p50_ms": p50,
        "p95_ms": p95,
        "p95_use_ms": use_time_p95,
        "last": {k: last.get(k) for k in ("ok", "status", "first_token_ms", "reason", "ts")},
        "consecutive_failures": fail_streak,
        "consecutive_successes": success_streak,
        "state": state_name,
    }


def should_open_managed_model_circuit(summary: dict[str, Any]) -> bool:
    return int(summary.get("consecutive_failures") or 0) >= CONSECUTIVE_FAILURES_TO_OPEN


def channel_state(state: dict[str, Any], channel_id: int, baseline_priority: int) -> dict[str, Any]:
    channels = state.setdefault("channels", {})
    key = str(channel_id)
    ch_state = channels.setdefault(
        key,
        {
            "recovering_runs_left": 0,
            "baseline_priority": baseline_priority,
        },
    )
    ch_state.setdefault("baseline_priority", baseline_priority)
    return ch_state


def managed_ability_state(state: dict[str, Any], family: str, model: str, channel_id: int) -> dict[str, Any]:
    abilities = state.setdefault("managed_abilities", {})
    key = f"{family}:{model}:{channel_id}"
    ability_state = abilities.setdefault(
        key,
        {
            "auto_disabled": False,
            "disabled_at": 0,
            "last_action": "none",
        },
    )
    ability_state.setdefault("auto_disabled", False)
    ability_state.setdefault("disabled_at", 0)
    ability_state.setdefault("last_action", "none")
    return ability_state


def managed_channel_state(state: dict[str, Any], family: str, channel_id: int) -> dict[str, Any]:
    channels = state.setdefault("managed_channels", {})
    key = f"{family}:{channel_id}"
    channel = channels.setdefault(key, {"auto_disabled": False, "disabled_at": 0, "last_action": "none"})
    channel.setdefault("auto_disabled", False)
    channel.setdefault("disabled_at", 0)
    channel.setdefault("last_action", "none")
    return channel


def execute_sql(env: dict[str, str], sql: str, dry_run: bool) -> None:
    if not dry_run:
        docker_mysql([], env, input_text=sql, capture=True)


def execute_guarded_update(env: dict[str, str], sql: str, dry_run: bool) -> bool:
    if dry_run:
        return True
    output = docker_mysql(["--batch", "--skip-column-names"], env, input_text=sql + "\nSELECT ROW_COUNT();\n")
    values = [line.strip() for line in output.splitlines() if line.strip()]
    return bool(values) and values[-1] == "1"


def set_model_ability_enabled(
    env: dict[str, str],
    family: TextFamily,
    channel_id: int,
    model: str,
    current_enabled: bool,
    target_enabled: bool,
    reason: str,
    dry_run: bool,
) -> bool:
    if not family.manage_model_abilities or not family.ability_group:
        raise RuntimeError("model ability update requires a managed family")
    expected_tag = (family.expected_tags or {}).get(channel_id)
    if not expected_tag or model not in family.models:
        raise RuntimeError("model ability update is outside the managed route")
    sql = f"""
UPDATE abilities AS ability
JOIN channels AS channel ON channel.id = ability.channel_id
SET ability.enabled = {1 if target_enabled else 0}
WHERE ability.channel_id = {int(channel_id)}
  AND ability.`group` = {shell_quote(family.ability_group)}
  AND ability.model = {shell_quote(model)}
  AND ability.tag = {shell_quote(expected_tag)}
  AND ability.enabled = {1 if current_enabled else 0}
  AND channel.id = {int(channel_id)}
  AND channel.status = 1
  AND channel.tag = {shell_quote(expected_tag)}
  AND REPLACE(COALESCE(channel.`group`, ''), ' ', '') = {shell_quote(family.ability_group)};
"""
    updated = execute_guarded_update(env, sql, dry_run)
    write_event(
        {
            "ts": now_iso(),
            "event": "model_ability_update",
            "family": family.name,
            "channel_id": channel_id,
            "model": model,
            "enabled": target_enabled,
            "reason": reason,
            "dry_run": dry_run,
            "updated": updated,
        }
    )
    return updated


def adopt_managed_disabled_channel(
    env: dict[str, str],
    family: TextFamily,
    channel_id: int,
    current_status: int,
    dry_run: bool,
) -> bool:
    if not family.manage_model_abilities or not family.ability_group:
        raise RuntimeError("channel adoption requires a managed family")
    expected_tag = (family.expected_tags or {}).get(channel_id)
    if not expected_tag or current_status not in {2, 3}:
        raise RuntimeError("channel adoption is outside the managed route")
    sql = f"""
UPDATE channels
SET status = 1
WHERE id = {int(channel_id)}
  AND status = {int(current_status)}
  AND tag = {shell_quote(expected_tag)}
  AND REPLACE(COALESCE(`group`, ''), ' ', '') = {shell_quote(family.ability_group)};
"""
    updated = execute_guarded_update(env, sql, dry_run)
    write_event(
        {
            "ts": now_iso(),
            "event": "managed_channel_adopted",
            "family": family.name,
            "channel_id": channel_id,
            "status_before": current_status,
            "dry_run": dry_run,
            "updated": updated,
        }
    )
    return updated


def owned_circuit(channel: dict[str, Any], owner: str) -> dict[str, Any]:
    if int(channel.get("status") or 0) != 3:
        return {}
    try:
        info = json.loads(str(channel.get("other_info") or "{}"))
    except json.JSONDecodeError:
        return {}
    circuit = info.get("monitor_circuit") if isinstance(info, dict) else None
    if not isinstance(circuit, dict) or circuit.get("owner") != owner:
        return {}
    if (
        not isinstance(circuit.get("disabled_at"), int)
        or not isinstance(circuit.get("abilities"), list)
        or info.get("status_reason") != f"provider_monitor:{owner}"
        or info.get("status_time") != circuit["disabled_at"]
    ):
        return {}
    if any(
        not isinstance(ability, dict)
        or any(not isinstance(ability.get(field), str) for field in ("group", "model", "tag"))
        for ability in circuit["abilities"]
    ):
        return {}
    return circuit


def set_channel_status(
    env: dict[str, str],
    channel_id: int,
    channel: dict[str, Any],
    status: int,
    owner: str,
    reason: str,
    dry_run: bool,
) -> bool:
    previous_status = int(channel["status"])
    if (previous_status, status) not in {(1, 3), (3, 1)}:
        raise ValueError("unsupported monitor channel transition")

    def literal(value: str) -> str:
        return "X'" + value.encode("utf-8").hex() + "'"

    snapshot_fields = ("tag", "group", "models", "base_url", "model_mapping", "key", "other_info")
    identity = " AND ".join(
        f"SHA2(COALESCE(`{field}`, ''), 256) = '{hashlib.sha256(str(channel.get(field) or '').encode()).hexdigest()}'"
        for field in snapshot_fields
    )
    info_json = """CASE WHEN JSON_VALID(other_info) THEN
        IF(JSON_TYPE(other_info) = 'OBJECT', other_info, '{}') ELSE '{}' END"""
    if status == 3:
        ability_sql = """
SELECT COALESCE(JSON_ARRAYAGG(JSON_OBJECT('group', `group`, 'model', model, 'tag', COALESCE(tag, ''))), JSON_ARRAY())
INTO @monitor_ability_snapshot FROM abilities WHERE channel_id = @monitor_channel_id AND enabled = 1;
UPDATE abilities SET enabled = 0 WHERE channel_id = @monitor_channel_id;
"""
        next_info = f"""JSON_SET({info_json}, '$.monitor_circuit',
            JSON_OBJECT('owner', {shell_quote(owner)}, 'disabled_at', @monitor_status_time,
                        'abilities', JSON_EXTRACT(@monitor_ability_snapshot, '$')),
            '$.status_reason', {shell_quote(f"provider_monitor:{owner}")},
            '$.status_time', @monitor_status_time)"""
    else:
        restore_abilities = owned_circuit(channel, owner).get("abilities", [])
        if not restore_abilities:
            return False
        restore = " OR ".join(
            "(BINARY a.`group` = " + literal(ability["group"])
            + " AND BINARY a.model = " + literal(ability["model"])
            + " AND BINARY COALESCE(a.tag, '') = " + literal(ability["tag"]) + ")"
            for ability in restore_abilities
        )
        ability_sql = f"""
UPDATE abilities AS a JOIN channels AS c ON c.id = a.channel_id
SET a.enabled = 1
WHERE a.channel_id = @monitor_channel_id
  AND FIND_IN_SET(a.model, COALESCE(c.models, '')) > 0
  AND FIND_IN_SET(a.`group`, REPLACE(COALESCE(c.`group`, ''), ' ', '')) > 0
  AND ({restore});
"""
        next_info = f"JSON_REMOVE({info_json}, '$.monitor_circuit', '$.status_reason', '$.status_time')"
    remark = f"latency_canary {now_iso()} {reason}"
    sql = f"""
START TRANSACTION;
SET @monitor_channel_id = NULL;
SET @monitor_status_time = UNIX_TIMESTAMP();
SELECT id INTO @monitor_channel_id FROM channels
WHERE id = {channel_id} AND status = {previous_status} AND {identity} FOR UPDATE;
{ability_sql}
UPDATE channels SET status = {status}, remark = {shell_quote(remark)}, other_info = {next_info}
WHERE id = @monitor_channel_id;
SELECT ROW_COUNT();
COMMIT;
"""
    updated = execute_guarded_update(env, sql, dry_run)
    write_event(
        {
            "ts": now_iso(),
            "event": "channel_status_update",
            "channel_id": channel_id,
            "status": status,
            "reason": reason,
            "dry_run": dry_run,
            "updated": updated,
        }
    )
    return updated


def set_channel_priority(env: dict[str, str], channel_id: int, priority: int, reason: str, dry_run: bool) -> None:
    remark = f"latency_canary {now_iso()} {reason}"
    sql = f"""
UPDATE channels
SET priority = {int(priority)}, remark = {shell_quote(remark)}
WHERE id = {int(channel_id)} AND COALESCE(priority, 0) <> {int(priority)};
UPDATE abilities
SET priority = {int(priority)}
WHERE channel_id = {int(channel_id)} AND COALESCE(priority, 0) <> {int(priority)};
"""
    execute_sql(env, sql, dry_run)
    write_event(
        {
            "ts": now_iso(),
            "event": "channel_priority_update",
            "channel_id": channel_id,
            "priority": priority,
            "reason": reason,
            "dry_run": dry_run,
        }
    )


def set_channel_weight(env: dict[str, str], channel_id: int, weight: int, reason: str, dry_run: bool) -> None:
    remark = f"latency_canary {now_iso()} {reason}"
    sql = f"""
UPDATE channels
SET weight = {int(weight)}, remark = {shell_quote(remark)}
WHERE id = {int(channel_id)} AND COALESCE(weight, 0) <> {int(weight)};
UPDATE abilities
SET weight = {int(weight)}
WHERE channel_id = {int(channel_id)} AND COALESCE(weight, 0) <> {int(weight)};
"""
    execute_sql(env, sql, dry_run)
    write_event(
        {
            "ts": now_iso(),
            "event": "channel_weight_update",
            "channel_id": channel_id,
            "weight": weight,
            "reason": reason,
            "dry_run": dry_run,
        }
    )


def score_channel(model_summaries: list[dict[str, Any]], baseline_rank: int) -> float:
    if not model_summaries:
        return 10_000_000.0
    p50_values = [summary["p50_ms"] for summary in model_summaries if summary.get("p50_ms") is not None]
    p95_values = [summary["p95_ms"] for summary in model_summaries if summary.get("p95_ms") is not None]
    use_time_p95_values = [summary["p95_use_ms"] for summary in model_summaries if summary.get("p95_use_ms") is not None]
    error_rate = statistics.mean([float(summary.get("error_rate") or 1.0) for summary in model_summaries])
    open_count = sum(1 for summary in model_summaries if summary.get("state") == "open")
    degraded_count = sum(1 for summary in model_summaries if summary.get("state") == "degraded")
    p50 = statistics.median(p50_values) if p50_values else P95_OPEN_MS
    p95 = max(p95_values) if p95_values else P95_OPEN_MS
    use_time_penalty = max(use_time_p95_values) * 0.08 if use_time_p95_values else 0
    return float(p50) + float(p95) * 0.35 + use_time_penalty + error_rate * 20_000 + open_count * 80_000 + degraded_count * 8_000 + baseline_rank * 25


def stream_status_from_other(other: dict[str, Any]) -> tuple[bool, str]:
    stream_status = other.get("stream_status")
    if not isinstance(stream_status, dict):
        return True, "real_ok"
    status = str(stream_status.get("status") or "ok")
    end_reason = str(stream_status.get("end_reason") or "")
    if status == "ok" and end_reason in {"", "done", "eof", "handler_stop"}:
        return True, "real_ok"
    if end_reason == "client_gone":
        return False, "real_client_gone"
    if end_reason == "timeout":
        return False, "real_timeout"
    if end_reason == "panic":
        return False, "real_panic"
    return False, "real_stream_error"


def load_real_request_rows(env: dict[str, str], state: dict[str, Any], families: tuple[TextFamily, ...]) -> list[dict[str, Any]]:
    channel_ids = sorted({channel_id for family in families for channel_id in family.channel_ids})
    models = sorted({model for family in families for model in family.models})
    if not channel_ids or not models or REAL_REQUEST_LIMIT <= 0:
        return []
    last_id = int(state.get("real_request_last_log_id") or 0)
    cutoff = now_ts() - REAL_REQUEST_LOOKBACK_SECONDS
    ids = ",".join(str(channel_id) for channel_id in channel_ids)
    model_filter = ",".join(shell_quote(model) for model in models)
    select = f"""
SELECT JSON_OBJECT(
  'id', id,
  'created_at', created_at,
  'model_name', model_name,
  'channel_id', channel_id,
  'use_time', use_time,
  'is_stream', is_stream,
  'prompt_tokens', prompt_tokens,
  'completion_tokens', completion_tokens,
  'other', COALESCE(other, '')
)
FROM logs
WHERE id > {last_id}
  AND created_at >= {cutoff}
  AND channel_id IN ({ids})
  AND model_name IN ({model_filter})
ORDER BY id ASC
LIMIT {int(REAL_REQUEST_LIMIT)}
"""
    return mysql_json(select, env)


def ingest_real_request_samples(
    families: tuple[TextFamily, ...],
    state: dict[str, Any],
    env: dict[str, str],
) -> dict[str, Any]:
    rows = load_real_request_rows(env, state, families)
    family_by_route: dict[tuple[int, str], TextFamily] = {}
    for family in families:
        for channel_id in family.channel_ids:
            for model in family.models:
                family_by_route[(channel_id, model)] = family

    ingested = 0
    skipped = 0
    max_id = int(state.get("real_request_last_log_id") or 0)
    for row in rows:
        log_id = int(row.get("id") or 0)
        max_id = max(max_id, log_id)
        channel_id = int(row.get("channel_id") or 0)
        model_name = str(row.get("model_name") or "")
        family = family_by_route.get((channel_id, model_name))
        if not family:
            skipped += 1
            continue
        try:
            other = json.loads(str(row.get("other") or "{}"))
            if not isinstance(other, dict):
                other = {}
        except Exception:
            other = {}
        request_path = str(other.get("request_path") or "")
        allowed_request_paths = (
            {"/v1/messages"}
            if family.request_format == "messages"
            else {"/v1/responses", "/v1/chat/completions"}
        )
        if request_path and request_path not in allowed_request_paths:
            skipped += 1
            continue
        frt = int(float(other.get("frt") or 0))
        if frt <= 0:
            skipped += 1
            continue
        ok, reason = stream_status_from_other(other)
        append_sample(
            state,
            family.name,
            model_name,
            channel_id,
            {
                "ts": int(row.get("created_at") or now_ts()),
                "ok": ok,
                "status": 200 if ok else 499,
                "first_token_ms": frt,
                "use_time_ms": int(row.get("use_time") or 0) * 1000,
                "reason": reason,
                "source": "real_request",
                "log_id": log_id,
            },
        )
        ingested += 1
    if max_id:
        state["real_request_last_log_id"] = max_id
    event = {
        "ts": now_iso(),
        "event": "real_request_latency_ingest",
        "rows": len(rows),
        "ingested": ingested,
        "skipped": skipped,
        "last_log_id": state.get("real_request_last_log_id", 0),
    }
    write_event(event)
    return event


def evaluate_managed_model_family(
    family: TextFamily,
    channels: dict[int, dict[str, Any]],
    state: dict[str, Any],
    env: dict[str, str],
    dry_run: bool,
    adopt_managed_disabled: bool,
) -> dict[str, Any]:
    if not family.manage_model_abilities or not family.ability_group:
        raise RuntimeError("managed model evaluation requires an ability group")
    abilities = load_abilities(env, family.channel_ids, family.ability_group)
    route_results: dict[str, Any] = {}
    futures: dict[concurrent.futures.Future[dict[str, Any]], tuple[int, str]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        for channel_id in family.channel_ids:
            channel = channels.get(channel_id)
            expected_tag = (family.expected_tags or {}).get(channel_id)
            if not channel or not expected_tag or str(channel.get("tag") or "") != expected_tag:
                continue
            if str(channel.get("group") or "").replace(" ", "") != family.ability_group:
                continue
            channel_models = set(split_models(channel))
            api_key = first_key(str(channel.get("key") or ""))
            base_url = str(channel.get("base_url") or "").strip()
            if not api_key or not base_url:
                continue
            model_mapping = parse_model_mapping(channel)
            for model in probe_models_for_channel(family, channel_id):
                if model not in channel_models:
                    continue
                ability = abilities.get((channel_id, model))
                if not ability or str(ability.get("tag") or "") != expected_tag:
                    continue
                upstream_model = model_mapping.get(model, model).strip()
                if not upstream_model:
                    continue
                request_format = (family.request_formats_by_channel or {}).get(channel_id)
                if not request_format:
                    request_format = (family.request_formats_by_tag or {}).get(expected_tag, family.request_format)
                requester = request_chat if request_format == "chat" else request_responses
                futures[pool.submit(requester, base_url, api_key, upstream_model)] = (channel_id, model)
        for future in concurrent.futures.as_completed(futures):
            channel_id, model = futures[future]
            result = future.result()
            route = append_sample(state, family.name, model, channel_id, result)
            route_results[f"{model}:{channel_id}"] = {
                "model": model,
                "channel_id": channel_id,
                "result": result,
                "summary": summarize_route(route),
            }

    channel_summaries: dict[int, dict[str, Any]] = {}
    for channel_id in family.channel_ids:
        channel = channels.get(channel_id)
        expected_tag = (family.expected_tags or {}).get(channel_id)
        if not channel:
            channel_summaries[channel_id] = {"missing": True}
            continue
        if not expected_tag or str(channel.get("tag") or "") != expected_tag:
            channel_summaries[channel_id] = {"tag_mismatch": True}
            continue
        if str(channel.get("group") or "").replace(" ", "") != family.ability_group:
            channel_summaries[channel_id] = {"group_mismatch": True}
            continue

        channel_models = set(split_models(channel))
        current_status = int(channel.get("status") or 0)
        adopted = False
        channel_action = "none"
        managed_ch_state = managed_channel_state(state, family.name, channel_id)
        if current_status == 3:
            if not managed_ch_state.get("auto_disabled") and not dry_run:
                managed_ch_state["auto_disabled"] = True
                managed_ch_state["disabled_at"] = now_ts()
                managed_ch_state["last_action"] = "observed_auto_disabled"
                for model in family.models:
                    ability = abilities.get((channel_id, model))
                    if ability and not bool(int(ability.get("enabled") or 0)):
                        ability_state = managed_ability_state(state, family.name, model, channel_id)
                        ability_state["auto_disabled"] = True
                        ability_state["disabled_at"] = int(managed_ch_state["disabled_at"])
                        ability_state["last_action"] = "channel_auto_disabled"
            cooldown_ok = now_ts() - int(managed_ch_state.get("disabled_at") or 0) >= RECOVER_COOLDOWN_SECONDS
            healthy_model_seen = any(
                int(((route_results.get(f"{model}:{channel_id}") or {}).get("summary") or {}).get("consecutive_successes") or 0)
                >= RECOVER_SUCCESS_STREAK
                for model in family.models
            )
            if managed_ch_state.get("auto_disabled") and cooldown_ok and healthy_model_seen:
                adopted = adopt_managed_disabled_channel(env, family, channel_id, 3, dry_run)
                if adopted:
                    channel_action = "would_recover_auto_disabled" if dry_run else "recovered_auto_disabled"
                    current_status = 1
                    if not dry_run:
                        managed_ch_state["auto_disabled"] = False
                        managed_ch_state["disabled_at"] = 0
                        managed_ch_state["last_action"] = "recovered_auto_disabled"
            else:
                channel_action = "auto_disabled_cooldown" if not cooldown_ok else "auto_disabled_health_wait"
        if adopt_managed_disabled and current_status == 2:
            adopted = adopt_managed_disabled_channel(env, family, channel_id, 2, dry_run)
            if adopted:
                channel_action = "would_adopt_manual_disabled" if dry_run else "adopted_manual_disabled"
                current_status = 1
                if not dry_run:
                    for model in family.models:
                        ability_state = managed_ability_state(state, family.name, model, channel_id)
                        ability_state["auto_disabled"] = True
                        ability_state["disabled_at"] = now_ts() - RECOVER_COOLDOWN_SECONDS
                        ability_state["last_action"] = "adopted_disabled"

        model_summaries: dict[str, Any] = {}
        for model in family.models:
            ability = abilities.get((channel_id, model))
            route_result = route_results.get(f"{model}:{channel_id}")
            if model not in channel_models:
                action = "not_published"
                if (
                    ability
                    and str(ability.get("tag") or "") == expected_tag
                    and bool(int(ability.get("enabled") or 0))
                ):
                    updated = set_model_ability_enabled(
                        env,
                        family,
                        channel_id,
                        model,
                        True,
                        False,
                        f"{family.name}_model_not_published",
                        dry_run,
                    )
                    action = (
                        "would_disable_not_published"
                        if dry_run
                        else "disabled_not_published" if updated else "guard_mismatch"
                    )
                model_summaries[model] = {
                    "enabled": False,
                    "auto_disabled": False,
                    "action": action,
                    "summary": {},
                }
                continue
            if not ability:
                model_summaries[model] = {"missing_ability": True, "action": "none"}
                continue
            if str(ability.get("tag") or "") != expected_tag:
                model_summaries[model] = {"tag_mismatch": True, "action": "none"}
                continue
            current_enabled = bool(int(ability.get("enabled") or 0))
            summary = dict((route_result or {}).get("summary") or {})
            ability_state = managed_ability_state(state, family.name, model, channel_id)
            action = "none"
            if current_status != 1:
                action = "channel_not_enabled"
            elif current_enabled and should_open_managed_model_circuit(summary):
                updated = set_model_ability_enabled(
                    env,
                    family,
                    channel_id,
                    model,
                    True,
                    False,
                    f"{family.name}_model_circuit_open",
                    dry_run,
                )
                action = "would_circuit_open" if dry_run else "circuit_open" if updated else "guard_mismatch"
                if updated and not dry_run:
                    ability_state["auto_disabled"] = True
                    ability_state["disabled_at"] = now_ts()
                    ability_state["last_action"] = "circuit_open"
                    current_enabled = False
            elif not current_enabled and ability_state.get("auto_disabled"):
                cooldown_ok = now_ts() - int(ability_state.get("disabled_at") or 0) >= RECOVER_COOLDOWN_SECONDS
                recent_success = int(summary.get("consecutive_successes") or 0) >= RECOVER_SUCCESS_STREAK
                if cooldown_ok and recent_success:
                    updated = set_model_ability_enabled(
                        env,
                        family,
                        channel_id,
                        model,
                        False,
                        True,
                        f"{family.name}_model_recovered",
                        dry_run,
                    )
                    action = "would_recover" if dry_run else "recovered" if updated else "guard_mismatch"
                    if updated and not dry_run:
                        ability_state["auto_disabled"] = False
                        ability_state["disabled_at"] = 0
                        ability_state["last_action"] = "recovered"
                        current_enabled = True
                else:
                    action = "cooldown_wait" if not cooldown_ok else "recovery_streak_wait"
            elif not current_enabled:
                action = "manual_disabled_noop"
            ability_state["last_checked_at"] = now_iso()
            model_summaries[model] = {
                "enabled": current_enabled,
                "auto_disabled": bool(ability_state.get("auto_disabled")),
                "action": action,
                "summary": summary,
            }

        channel_summaries[channel_id] = {
            "channel_id": channel_id,
            "status": current_status,
            "priority": int(channel.get("priority") or 0),
            "adopted": adopted,
            "action": channel_action,
            "models": model_summaries,
        }

    event = {
        "ts": now_iso(),
        "event": "managed_model_circuit_family",
        "family": family.name,
        "dry_run": dry_run,
        "routes": route_results,
        "channels": channel_summaries,
    }
    write_event(event)
    return event


def evaluate_text_family(
    family: TextFamily,
    channels: dict[int, dict[str, Any]],
    state: dict[str, Any],
    env: dict[str, str],
    dry_run: bool,
    adopt_managed_disabled: bool = False,
) -> dict[str, Any]:
    if family.manage_model_abilities:
        return evaluate_managed_model_family(
            family,
            channels,
            state,
            env,
            dry_run,
            adopt_managed_disabled,
        )
    route_results: dict[str, Any] = {}
    futures: dict[concurrent.futures.Future[dict[str, Any]], tuple[int, str]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        for channel_id in family.channel_ids:
            channel = channels.get(channel_id)
            if not channel:
                continue
            expected_tag = (family.expected_tags or {}).get(channel_id)
            if expected_tag and str(channel.get("tag") or "") != expected_tag:
                continue
            protocol = (family.request_formats_by_tag or {}).get(expected_tag, family.request_format)
            requester = {"messages": request_messages, "chat": request_chat, "responses": request_responses}[protocol]
            channel_models = split_models(channel)
            api_key = first_key(str(channel.get("key") or ""))
            base_url = str(channel.get("base_url") or "").strip()
            if not api_key or not base_url:
                continue
            model_mapping = parse_model_mapping(channel)
            for model in probe_models_for_channel(family, channel_id):
                if model not in channel_models:
                    continue
                upstream_model = model_mapping.get(model, model).strip()
                if upstream_model:
                    futures[pool.submit(requester, base_url, api_key, upstream_model)] = (channel_id, model)
        for future in concurrent.futures.as_completed(futures):
            channel_id, model = futures[future]
            result = future.result()
            result.pop("preview", None)
            route = append_sample(state, family.name, model, channel_id, result)
            summary = summarize_route(route)
            route_results[f"{model}:{channel_id}"] = {
                "model": model,
                "channel_id": channel_id,
                "result": result,
                "summary": summary,
            }

    priorities = sorted(set(family.baseline_priorities.values()), reverse=True)
    lowest_priority = priorities[-1] if priorities else 1
    channel_summaries: dict[int, dict[str, Any]] = {}
    for index, channel_id in enumerate(family.channel_ids):
        channel = channels.get(channel_id)
        if not channel:
            channel_summaries[channel_id] = {"missing": True}
            continue
        expected_tag = (family.expected_tags or {}).get(channel_id)
        if expected_tag and str(channel.get("tag") or "") != expected_tag:
            channel_summaries[channel_id] = {"tag_mismatch": True}
            continue
        baseline = family.baseline_priorities.get(channel_id, int(channel.get("priority") or 0))
        ch_state = channel_state(state, channel_id, baseline)
        model_summaries = [
            route_results[key]["summary"]
            for key in route_results
            if route_results[key]["channel_id"] == channel_id
        ]
        score = score_channel(model_summaries, index)
        hard_unhealthy = bool(model_summaries) and all(summary.get("state") == "open" for summary in model_summaries)
        degraded = bool(model_summaries) and any(summary.get("state") in {"open", "degraded"} for summary in model_summaries)
        current_status = int(channel.get("status") or 0)
        channel_summaries[channel_id] = {
            "channel_id": channel_id,
            "current_status": current_status,
            "current_priority": int(channel.get("priority") or 0),
            "baseline_priority": baseline,
            "score": round(score, 3),
            "hard_unhealthy": hard_unhealthy,
            "degraded": degraded,
            "model_summaries": model_summaries,
            "auto_disabled": bool(owned_circuit(channel, family.name)),
            "recovering_runs_left": int(ch_state.get("recovering_runs_left") or 0),
            "action": "none",
        }

    if not family.manage_channel_status:
        event = {
            "ts": now_iso(),
            "event": "text_latency_family",
            "family": family.name,
            "dry_run": dry_run,
            "routes": route_results,
            "channels": channel_summaries,
        }
        write_event(event)
        return event

    enabled_count = sum(1 for channel in channel_summaries.values() if channel.get("current_status") == 1)
    for channel_id, summary in channel_summaries.items():
        if summary.get("missing") or summary.get("tag_mismatch"):
            continue
        ch_state = channel_state(state, channel_id, int(summary["baseline_priority"]))
        current_status = int(summary["current_status"])
        if (
            family.allow_disable
            and current_status == 1
            and summary["hard_unhealthy"]
            and enabled_count > 1
        ):
            if not set_channel_status(
                env, channel_id, channels[channel_id], 3, family.name, f"{family.name}_circuit_open", dry_run,
            ):
                summary["action"] = "guard_mismatch"
                continue
            ch_state["recovering_runs_left"] = 0
            summary["action"] = "would_circuit_open" if dry_run else "circuit_open"
            summary["auto_disabled"] = True
            summary["current_status"] = 3
            enabled_count -= 1
        elif current_status == 3:
            circuit = owned_circuit(channels[channel_id], family.name)
            if not circuit:
                summary["action"] = "manual_review_no_ability_snapshot"
                continue
            cooldown_ok = now_ts() - circuit["disabled_at"] >= RECOVER_COOLDOWN_SECONDS
            model_summaries = summary["model_summaries"]
            recent_success = bool(model_summaries) and all(
                model_summary.get("consecutive_successes", 0) >= RECOVER_SUCCESS_STREAK
                for model_summary in model_summaries
            )
            if not cooldown_ok:
                summary["action"] = "cooldown_wait"
            elif not recent_success:
                summary["action"] = "recovery_streak_wait"
            else:
                if not set_channel_status(
                    env, channel_id, channels[channel_id], 1, family.name, f"{family.name}_half_open_recover", dry_run,
                ):
                    summary["action"] = "guard_mismatch"
                    continue
                ch_state["recovering_runs_left"] = RECOVERING_RUNS
                summary["action"] = "would_half_open_recover" if dry_run else "half_open_recover"
                summary["auto_disabled"] = False
                summary["current_status"] = 1
                enabled_count += 1

    rankable = [
        summary
        for summary in channel_summaries.values()
        if not summary.get("missing")
        and not summary.get("tag_mismatch")
        and int(summary.get("current_status") or 0) == 1
    ]
    rankable.sort(key=lambda item: (item.get("hard_unhealthy", False), float(item.get("score") or 10_000_000)))
    for rank, summary in enumerate(rankable):
        channel_id = int(summary["channel_id"])
        ch_state = channel_state(state, channel_id, int(summary["baseline_priority"]))
        target_priority = priorities[min(rank, len(priorities) - 1)] if priorities else int(summary["baseline_priority"])
        target_weight = 100
        if int(ch_state.get("recovering_runs_left") or 0) > 0:
            target_priority = min(target_priority, lowest_priority)
            target_weight = 25
            ch_state["recovering_runs_left"] = max(0, int(ch_state.get("recovering_runs_left") or 0) - 1)
        elif summary.get("hard_unhealthy") and enabled_count <= 1:
            target_weight = 25
            if summary["action"] == "none":
                summary["action"] = "soft_circuit_no_fallback"
        elif summary.get("degraded"):
            target_weight = 50
        if int(summary.get("current_priority") or 0) != target_priority:
            set_channel_priority(env, channel_id, target_priority, f"{family.name}_score_rank_{rank + 1}", dry_run)
            summary["action"] = f"rank_priority_{target_priority}"
        current_weight = int(channels[channel_id].get("weight") or 0)
        if current_weight != target_weight:
            set_channel_weight(env, channel_id, target_weight, f"{family.name}_weight_{target_weight}", dry_run)
        ch_state["last_score"] = summary["score"]
        ch_state["last_checked_at"] = now_iso()

    event = {
        "ts": now_iso(),
        "event": "text_latency_family",
        "family": family.name,
        "dry_run": dry_run,
        "routes": route_results,
        "channels": channel_summaries,
        "ranked_channel_ids": [item["channel_id"] for item in rankable],
    }
    write_event(event)
    return event


def docker_logs_since(seconds: int) -> str:
    result = subprocess.run(
        [
            "docker",
            "logs",
            "--since",
            f"{int(seconds)}s",
            "--tail",
            str(max(1, DOCKER_LOG_TAIL_LINES)),
            "shenxiang-new-api",
        ],
        text=True,
        encoding="utf-8",
        errors="replace",
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    if result.returncode != 0:
        raise RuntimeError(f"docker logs failed: {(result.stdout or '').strip()[:300]}")
    return result.stdout or ""


def summarize_monitor_results(results: dict[str, Any]) -> dict[str, Any]:
    summaries: dict[str, Any] = {}
    for name, result in results.items():
        if not isinstance(result, dict):
            summaries[name] = {"status": "recorded"}
            continue
        routes = result.get("routes")
        channels = result.get("channels")
        summaries[name] = {
            "route_count": len(routes) if isinstance(routes, dict) else 0,
            "channel_count": len(channels) if isinstance(channels, dict) else 0,
        }
        if "ok" in result:
            summaries[name]["ok"] = bool(result.get("ok"))
    return summaries


def monitor_results_ok(results: dict[str, Any]) -> bool:
    for required_result in ("gateway_responses_canary", "managed_codex_token_routes"):
        result = results.get(required_result)
        if isinstance(result, dict) and result.get("ok") is not True:
            return False
    return True


def evaluate_gateway_responses_canary(env: dict[str, str]) -> dict[str, Any]:
    rows = mysql_json(
        "SELECT JSON_OBJECT("
        "'token_id', id, 'user_id', user_id, 'status', status, 'api_key', `key`, "
        "'group_name', COALESCE(`group`, ''), 'model_limits', COALESCE(model_limits, '')"
        ") FROM tokens WHERE deleted_at IS NULL AND user_id = 1 AND name = "
        + shell_quote(ADMIN_CODEX_TOKEN_NAME)
        + " AND status = 1 ORDER BY id ASC LIMIT 2",
        env,
    )
    if len(rows) != 1:
        raise RuntimeError("gateway canary requires exactly one enabled admin Codex token")
    token = rows[0]
    if int(token.get("user_id") or 0) != ADMIN_SYSTEM_TOKEN_USER_ID:
        raise RuntimeError("gateway canary token is not admin-owned")
    api_key = str(token.get("api_key") or "").strip()
    if not api_key:
        raise RuntimeError("gateway canary admin token has no key")
    if not api_key.startswith("sk-"):
        api_key = "sk-" + api_key
    models = [
        model.strip()
        for model in str(token.get("model_limits") or "").split(",")
        if model.strip().startswith("gpt-") and "image" not in model.lower()
    ]
    if not models:
        raise RuntimeError("gateway canary admin token has no Codex text model")
    model = models[0]
    result = request_responses(GATEWAY_RESPONSES_BASE_URL, api_key, model)
    event = {
        "ts": now_iso(),
        "event": "gateway_responses_canary",
        "ok": bool(result.get("ok")),
        "status": int(result.get("status") or 0),
        "reason": str(result.get("reason") or ""),
        "token_id": int(token.get("token_id") or 0),
        "user_id": ADMIN_SYSTEM_TOKEN_USER_ID,
        "group": str(token.get("group_name") or "default"),
        "model": model,
    }
    write_event(event)
    return event


def find_recent_image2_primary_524s() -> list[str]:
    logs = docker_logs_since(IMAGE2_PRIMARY["lookback_seconds"])
    pattern = re.compile(
        r"\|\s*([A-Za-z0-9]+)\s*\|\s*channel error "
        rf"\(channel #{IMAGE2_PRIMARY['channel_id']}, status code: {IMAGE2_PRIMARY['status_code']}\)"
    )
    matches = sorted(set(pattern.findall(logs)))
    if not matches:
        error_marker = re.compile(
            rf"channel error \(channel #{IMAGE2_PRIMARY['channel_id']}, status code: {IMAGE2_PRIMARY['status_code']}\)"
        )
        unparsed = [line for line in logs.splitlines() if error_marker.search(line)]
        if unparsed:
            write_event({"type": "warn", "msg": "image2_primary errors found but request ids were not parseable; synthetic ids used"})
            matches = sorted({
                "unparsed-" + hashlib.sha1(line.encode("utf-8", "ignore")).hexdigest()[:16]
                for line in unparsed
            })
    return matches


def load_channels_by_id(env: dict[str, str], channel_ids: list[int]) -> dict[int, dict[str, Any]]:
    return load_channels(env, channel_ids)


def evaluate_image2_primary(channels_by_id: dict[int, dict[str, Any]], state: dict[str, Any], env: dict[str, str], dry_run: bool) -> dict[str, Any]:
    spec = IMAGE2_PRIMARY
    primary = channels_by_id.get(spec["channel_id"])
    fallback = channels_by_id.get(spec["fallback_channel_id"])
    if not primary or not fallback:
        return {
            "action": "missing_channel",
            "primary_channel_id": spec["channel_id"],
            "fallback_channel_id": spec["fallback_channel_id"],
        }

    provider_state = state.setdefault("providers", {}).setdefault(
        spec["name"],
        {"failures": 0, "recoveries": 0, "auto_disabled": False, "seen_request_ids": [], "disabled_at": 0},
    )
    seen = set(provider_state.get("seen_request_ids") or [])
    recent_request_ids = find_recent_image2_primary_524s()
    new_request_ids = [request_id for request_id in recent_request_ids if request_id not in seen]

    provider_state["seen_request_ids"] = sorted((seen | set(recent_request_ids)))[-200:]
    current_status = int(primary.get("status") or 0)
    fallback_ready = int(fallback.get("status") or 0) == 1
    action = "none"

    if current_status == 1:
        provider_state["auto_disabled"] = False
        provider_state["disabled_at"] = 0
        if new_request_ids:
            provider_state["failures"] = int(provider_state.get("failures", 0)) + len(new_request_ids)
            provider_state["recoveries"] = 0
            if provider_state["failures"] >= spec["disable_threshold"]:
                if fallback_ready:
                    if set_channel_status(
                        env, spec["channel_id"], primary, 3, spec["name"], "image2_primary_524_failover", dry_run,
                    ):
                        provider_state["auto_disabled"] = True
                        provider_state["disabled_at"] = now_ts()
                        action = "auto_disable_primary"
                    else:
                        action = "guard_mismatch"
                else:
                    action = "hold_primary_fallback_unavailable"
        else:
            provider_state["failures"] = 0
            provider_state["recoveries"] = int(provider_state.get("recoveries", 0)) + 1
    elif current_status == 3:
        circuit = owned_circuit(primary, spec["name"])
        if not circuit:
            action = "manual_review_no_ability_snapshot"
        elif now_ts() - circuit["disabled_at"] < spec["recover_cooldown_seconds"]:
            action = "cooldown_wait"
        elif not set_channel_status(
            env, spec["channel_id"], primary, 1, spec["name"], "image2_primary_cooldown_recover", dry_run,
        ):
            action = "guard_mismatch"
        else:
            provider_state["auto_disabled"] = False
            provider_state["failures"] = 0
            provider_state["recoveries"] = int(provider_state.get("recoveries", 0)) + 1
            action = "recover_enable_primary"
    else:
        action = "manual_status_noop"

    provider_state["last_checked_at"] = now_iso()
    provider_state["last_action"] = action
    provider_state["recent_request_ids"] = recent_request_ids[-20:]
    provider_state["last_new_failure_count"] = len(new_request_ids)

    event = {
        "ts": now_iso(),
        "event": "image2_primary_guard",
        "provider": spec["name"],
        "model": spec["model"],
        "primary_channel_id": spec["channel_id"],
        "fallback_channel_id": spec["fallback_channel_id"],
        "primary_status_before": primary.get("status"),
        "fallback_status": fallback.get("status"),
        "fallback_ready": fallback_ready,
        "recent_failure_count": len(recent_request_ids),
        "new_failure_count": len(new_request_ids),
        "failure_count": provider_state.get("failures", 0),
        "dry_run": dry_run,
        "action": action,
    }
    write_event(event)
    return event


def load_image_long_tail_rows(env: dict[str, str], channel_ids: list[int]) -> list[dict[str, Any]]:
    if not channel_ids or IMAGE_REAL_REQUEST_LIMIT <= 0:
        return []
    cutoff = now_ts() - IMAGE_REAL_REQUEST_LOOKBACK_SECONDS
    ids = ",".join(str(channel_id) for channel_id in channel_ids)
    model = shell_quote(str(IMAGE_LONG_TAIL["model"]))
    select = f"""
SELECT JSON_OBJECT(
  'id', id,
  'created_at', created_at,
  'channel_id', channel_id,
  'type', type,
  'use_time', use_time,
  'content', LEFT(COALESCE(content, ''), 220),
  'other', LEFT(COALESCE(other, ''), 1200)
)
FROM logs
WHERE created_at >= {cutoff}
  AND model_name = {model}
  AND channel_id IN ({ids})
  AND use_time > 0
ORDER BY id DESC
LIMIT {int(IMAGE_REAL_REQUEST_LIMIT)}
"""
    return mysql_json(select, env)


def row_is_media_failure(row: dict[str, Any]) -> bool:
    content = str(row.get("content") or "")
    other = str(row.get("other") or "")
    return (
        int(row.get("type") or 0) == 5
        or '"failure_kind":"media_task_failed"' in other
        or '"task_status":"FAILURE"' in other
        or "任务失败" in content
    )


def evaluate_image_long_tail_real_p95(
    channels_by_id: dict[int, dict[str, Any]],
    state: dict[str, Any],
    env: dict[str, str],
    dry_run: bool,
) -> dict[str, Any]:
    configured_channel_ids = parse_int_list(IMAGE_LONG_TAIL_CHANNEL_IDS)
    channel_ids = [channel_id for channel_id in configured_channel_ids if channel_id in channels_by_id]
    if not channel_ids:
        return {"event": IMAGE_LONG_TAIL["name"], "action": "missing_channel", "configured_channel_ids": configured_channel_ids}

    rows = load_image_long_tail_rows(env, channel_ids)
    by_channel: dict[int, list[dict[str, Any]]] = {channel_id: [] for channel_id in channel_ids}
    for row in rows:
        channel_id = int(row.get("channel_id") or 0)
        if channel_id in by_channel:
            by_channel[channel_id].append(row)

    available_channels = [
        channel_id
        for channel_id in channel_ids
        if int(channels_by_id.get(channel_id, {}).get("status") or 0) == 1
    ]
    summaries: dict[int, dict[str, Any]] = {}
    for index, channel_id in enumerate(channel_ids):
        channel = channels_by_id.get(channel_id, {})
        channel_rows = by_channel.get(channel_id, [])
        use_times_ms = [int(row.get("use_time") or 0) * 1000 for row in channel_rows if int(row.get("use_time") or 0) > 0]
        failures = sum(1 for row in channel_rows if row_is_media_failure(row))
        p95_ms = percentile(use_times_ms, 0.95)
        max_ms = max(use_times_ms) if use_times_ms else None
        current_weight = int(channel.get("weight") or 0)
        target_weight = current_weight if current_weight > 0 else 100
        action = "none"
        severity = "insufficient_samples" if len(use_times_ms) < 2 else "healthy"
        if p95_ms is not None and len(use_times_ms) >= 2:
            target_weight = 100
            if p95_ms >= IMAGE_REAL_REQUEST_P95_SEVERE_MS:
                severity = "severe_long_tail"
                target_weight = 25
            elif p95_ms >= IMAGE_REAL_REQUEST_P95_DEGRADE_MS:
                severity = "degraded_long_tail"
                target_weight = 50
        if failures and len(channel_rows) >= 2 and failures / max(len(channel_rows), 1) >= DEGRADE_ERROR_RATE:
            severity = "failure_degraded" if severity == "healthy" else severity
            target_weight = min(target_weight, 50)
        if target_weight < 100 and len(available_channels) <= 1:
            target_weight = min(75, max(target_weight, 75))
            action = "soft_degrade_no_fallback"

        baseline_priority = int(channel.get("priority") or 0)
        ch_state = channel_state(state, channel_id, baseline_priority)
        ch_state["last_image_p95_ms"] = p95_ms
        ch_state["last_image_max_ms"] = max_ms
        ch_state["last_image_sample_count"] = len(use_times_ms)
        ch_state["last_image_severity"] = severity
        ch_state["last_checked_at"] = now_iso()

        if current_weight != target_weight:
            set_channel_weight(env, channel_id, target_weight, f"{IMAGE_LONG_TAIL['name']}_{severity}", dry_run)
            if action == "none":
                action = f"weight_{target_weight}"

        summaries[channel_id] = {
            "channel_id": channel_id,
            "current_status": int(channel.get("status") or 0),
            "current_weight": current_weight,
            "target_weight": target_weight,
            "current_priority": baseline_priority,
            "sample_count": len(use_times_ms),
            "failure_count": failures,
            "p95_use_ms": p95_ms,
            "max_use_ms": max_ms,
            "severity": severity,
            "action": action,
            "rank": index + 1,
        }

    event = {
        "ts": now_iso(),
        "event": IMAGE_LONG_TAIL["name"],
        "model": IMAGE_LONG_TAIL["model"],
        "dry_run": dry_run,
        "lookback_seconds": IMAGE_REAL_REQUEST_LOOKBACK_SECONDS,
        "rows": len(rows),
        "configured_channel_ids": configured_channel_ids,
        "available_channel_ids": available_channels,
        "channels": summaries,
    }
    write_event(event)
    return event


def select_text_families(raw_names: list[str] | None) -> tuple[TextFamily, ...]:
    if not raw_names:
        return TEXT_FAMILIES
    requested = {
        name.strip()
        for raw_name in raw_names
        for name in raw_name.split(",")
        if name.strip()
    }
    known = {family.name: family for family in TEXT_FAMILIES}
    unknown = sorted(requested - set(known))
    if unknown:
        raise ValueError("unknown provider monitor families: " + ",".join(unknown))
    return tuple(family for family in TEXT_FAMILIES if family.name in requested)


def all_configured_channel_ids(families: tuple[TextFamily, ...] = TEXT_FAMILIES, include_images: bool = True) -> list[int]:
    ids: set[int] = set()
    if include_images:
        ids.update({IMAGE2_PRIMARY["channel_id"], IMAGE2_PRIMARY["fallback_channel_id"]})
        ids.update(parse_int_list(IMAGE_LONG_TAIL_CHANNEL_IDS))
    for family in families:
        ids.update(family.channel_ids)
    return sorted(ids)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="probe and log without database changes")
    parser.add_argument("--no-probe", action="store_true", help="only print current state")
    parser.add_argument(
        "--family",
        action="append",
        help="run only the named text family; may be repeated or comma-separated",
    )
    parser.add_argument(
        "--adopt-managed-disabled",
        action="store_true",
        help="one-time adoption of exact-tag managed channels currently manually disabled",
    )
    args = parser.parse_args()
    selected_families = select_text_families(args.family)
    family_only = bool(args.family)

    ROOT.joinpath("logs").mkdir(exist_ok=True)
    ROOT.joinpath("data").mkdir(exist_ok=True)
    with LOCK_PATH.open("w") as lock_fp:
        fcntl.flock(lock_fp, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with MODEL_SYNC_LOCK_PATH.open("a") as model_sync_lock_fp:
            os.chmod(MODEL_SYNC_LOCK_PATH, 0o600)
            fcntl.flock(model_sync_lock_fp, fcntl.LOCK_EX | fcntl.LOCK_NB)
            env = load_dotenv(ROOT / ".env")
            required = ["MYSQL_ROOT_PASSWORD", "MYSQL_DATABASE"]
            missing = [key for key in required if not env.get(key)]
            if missing:
                raise RuntimeError(f"missing env keys: {','.join(missing)}")

            selected_families = resolve_dynamic_text_families(env, selected_families)

            channels = load_channels(
                env,
                all_configured_channel_ids(selected_families, include_images=not family_only),
            )
            state = load_state(repair=not (args.dry_run or args.no_probe))
            if args.no_probe:
                print(
                    json.dumps(
                        sanitize_for_event({
                            "text_families": [family.__dict__ for family in selected_families],
                            "channels": {channel_id: redact_channel(channel) for channel_id, channel in channels.items()},
                            "state": state,
                        }),
                        ensure_ascii=False,
                        default=str,
                    )
                )
                return 0

            results: dict[str, Any] = {}
            if not family_only:
                results["gateway_responses_canary"] = evaluate_gateway_responses_canary(env)
                real_request_families = tuple(
                    family for family in selected_families if not family.manage_model_abilities
                )
                results["real_request_latency_ingest"] = ingest_real_request_samples(
                    real_request_families,
                    state,
                    env,
                )
                results[IMAGE2_PRIMARY["name"]] = evaluate_image2_primary(
                    load_channels_by_id(env, [IMAGE2_PRIMARY["channel_id"], IMAGE2_PRIMARY["fallback_channel_id"]]),
                    state,
                    env,
                    args.dry_run,
                )
                results[IMAGE_LONG_TAIL["name"]] = evaluate_image_long_tail_real_p95(
                    channels,
                    state,
                    env,
                    args.dry_run,
                )
            for family in selected_families:
                results[family.name] = evaluate_text_family(
                    family,
                    channels,
                    state,
                    env,
                    args.dry_run,
                    args.adopt_managed_disabled,
                )
            results["managed_codex_token_routes"] = reconcile_managed_codex_token_routes(
                env,
                state,
                args.dry_run,
            )
            if not args.dry_run:
                save_state(state)
            ok = monitor_results_ok(results)
            print(
                json.dumps(
                    {
                        "ok": ok,
                        "dry_run": args.dry_run,
                        "summary": summarize_monitor_results(results),
                    },
                    ensure_ascii=False,
                    separators=(",", ":"),
                )
            )
            return 0 if ok else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except BlockingIOError:
        print(json.dumps({"ok": False, "error": "provider monitor already running"}, ensure_ascii=False), file=os.sys.stderr)
        raise SystemExit(75)
    except Exception as exc:
        safe_error = redact_text(str(exc))[:500]
        write_event({"ts": now_iso(), "event": "provider_monitor_error", "error": safe_error})
        print(json.dumps({"ok": False, "error": safe_error}, ensure_ascii=False), file=os.sys.stderr)
        raise SystemExit(1)
