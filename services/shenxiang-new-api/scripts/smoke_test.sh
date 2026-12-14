#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/shenxiang-new-api}"
ADMIN_SYSTEM_TOKEN_USER_ID="1"
TOKEN_PROFILE="${TOKEN_PROFILE:-codex}"
REQUEST_MODE="${REQUEST_MODE:-models}"

usage() {
  cat <<'EOF'
Usage:
  smoke_test.sh [--profile codex|image|claude|video] [--mode models|catalog|chat|responses]

System smoke tests must use an admin-owned token only. This script never
accepts a raw API key argument; it resolves a token from MySQL where user_id=1.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --profile)
      TOKEN_PROFILE="${2:-}"
      shift 2
      ;;
    --mode)
      REQUEST_MODE="${2:-}"
      shift 2
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: raw API keys or unknown arguments are not accepted: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

case "$TOKEN_PROFILE" in
  codex) TOKEN_NAME="星人 Codex 文本令牌"; MODEL="gpt-6.1-sol" ;;
  image) TOKEN_NAME="星人图像生成令牌"; MODEL="gpt-image-2-4K" ;;
  claude) TOKEN_NAME="星人 Claude 高阶令牌"; MODEL="claude-sonnet-4-6" ;;
  video) TOKEN_NAME="星人视频生成令牌"; MODEL="seedance-2.0-cl-mini" ;;
  *)
    echo "ERROR: unsupported token profile: ${TOKEN_PROFILE}" >&2
    usage >&2
    exit 2
    ;;
esac

case "$REQUEST_MODE" in
  models|catalog|chat|responses) ;;
  *)
    echo "ERROR: unsupported mode: ${REQUEST_MODE}" >&2
    usage >&2
    exit 2
    ;;
esac

cd "$APP_DIR"

if [ ! -f .env ]; then
  echo "ERROR: ${APP_DIR}/.env not found" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
. "$APP_DIR/.env"
set +a

HOST_BIND_PORT="${HOST_BIND_PORT:-3120}"
LOCAL_BASE="http://127.0.0.1:${HOST_BIND_PORT}"
PUBLIC_BASE="${PUBLIC_API_BASE_URL:-${LOCAL_BASE}}"
MYSQL_CONTAINER="${MYSQL_CONTAINER:-shenxiang-new-api-mysql}"

echo "Testing local address: ${LOCAL_BASE}"
curl -fsSI "$LOCAL_BASE" | sed -n '1,20p'

echo "Resolving admin system token: user_id=${ADMIN_SYSTEM_TOKEN_USER_ID}, name=${TOKEN_NAME}"
token_row="$(
  docker exec -i "$MYSQL_CONTAINER" sh -lc 'mysql --default-character-set=utf8mb4 --batch --raw --skip-column-names -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' <<SQL
SET NAMES utf8mb4;
SELECT id, user_id, status, CASE WHEN \`key\` LIKE 'sk-%' THEN \`key\` ELSE CONCAT('sk-', \`key\`) END
FROM tokens
WHERE deleted_at IS NULL
  AND user_id = ${ADMIN_SYSTEM_TOKEN_USER_ID}
  AND name = '${TOKEN_NAME}'
  AND status = 1
ORDER BY id ASC
LIMIT 1;
SQL
)"

if [ -z "$token_row" ]; then
  echo "ERROR: enabled admin system token not found for profile=${TOKEN_PROFILE}" >&2
  exit 1
fi

IFS=$'\t' read -r token_id token_user_id token_status api_key <<EOF
$token_row
EOF

if [ "$token_user_id" != "$ADMIN_SYSTEM_TOKEN_USER_ID" ] || [ "$token_status" != "1" ]; then
  echo "ERROR: resolved token is not an enabled admin token (token_id=${token_id}, user_id=${token_user_id}, status=${token_status})" >&2
  exit 1
fi

echo "Using admin token metadata only: token_id=${token_id}, user_id=${token_user_id}, profile=${TOKEN_PROFILE}"

curl_with_admin_auth() {
  local url="$1"
  shift
  curl -fsS --config - "$@" "$url" <<EOF
header = "Authorization: Bearer ${api_key}"
EOF
}

# Select from the token's public, routable model list. Restricted admin keys
# need not retain the historical default model; never widen their permissions
# merely to make a smoke test pass.
if [ "$TOKEN_PROFILE" = "codex" ] && [[ "$REQUEST_MODE" == "chat" || "$REQUEST_MODE" == "responses" ]]; then
  visible_models="$(curl_with_admin_auth "${PUBLIC_BASE%/}/v1/models")"
  MODEL="$(printf '%s' "$visible_models" | python3 -c '
import json, sys
payload = json.load(sys.stdin)
models = {item.get("id") for item in payload.get("data", []) if isinstance(item, dict)}
for candidate in ("gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-sol", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.4-mini", "gpt-5.4"):
    if candidate in models:
        print(candidate)
        break
else:
    raise SystemExit("no permitted routable Codex text model for smoke test")
')"
  echo "Selected permitted smoke model: ${MODEL}"
fi

case "$REQUEST_MODE" in
  models)
    echo "Testing /v1/models"
    curl_with_admin_auth "${PUBLIC_BASE%/}/v1/models" | sed -n '1,80p'
    ;;
  catalog)
    if [ "$TOKEN_PROFILE" != "codex" ]; then
      echo "ERROR: --mode catalog is only allowed with --profile codex" >&2
      exit 2
    fi
    CODEX_CLIENT_VERSION="${CODEX_CLIENT_VERSION:-0.177.0}"
    if [[ ! "$CODEX_CLIENT_VERSION" =~ ^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}(-[A-Za-z0-9.-]{1,32})?$ ]]; then
      echo "ERROR: CODEX_CLIENT_VERSION must be a semantic version" >&2
      exit 2
    fi
    echo "Testing Codex-native catalog for client_version=${CODEX_CLIENT_VERSION}"
    curl_with_admin_auth "${PUBLIC_BASE%/}/v1/models?client_version=${CODEX_CLIENT_VERSION}" | python3 -c '
import json, sys
payload = json.load(sys.stdin)
models = payload.get("models") or []
astra = next((model for model in models if model.get("slug") == "gpt-6.3-astra"), None)
if astra is None:
    raise SystemExit("Codex catalog does not expose gpt-6.3-astra to the admin Codex token")
efforts = [item.get("effort") for item in astra.get("supported_reasoning_levels") or []]
expected = ["low", "medium", "high", "xhigh", "max"]
if efforts != expected:
    raise SystemExit("Codex catalog has unexpected GPT-6.3 reasoning levels")
if astra.get("multi_agent_reasoning_effort") != "max":
    raise SystemExit("Codex catalog does not map Ultra to max for GPT-6.3")
print("Codex catalog passed: gpt-6.3-astra, low/medium/high/xhigh/max, Ultra maps to max")
'
    ;;
  chat)
    if [ "$TOKEN_PROFILE" != "codex" ]; then
      echo "ERROR: --mode chat is only allowed with --profile codex" >&2
      exit 2
    fi
    echo "Testing /v1/chat/completions with admin token"
    curl_with_admin_auth "${PUBLIC_BASE%/}/v1/chat/completions" \
      -H "Content-Type: application/json" \
      -H "User-Agent: shenxiang-admin-smoke/20260704" \
      -d '{
        "model": "'"${MODEL}"'",
        "messages": [
          {"role": "user", "content": "Reply with OK only."}
        ],
        "stream": false,
        "max_tokens": 4
      }' | sed -n '1,120p'
    ;;
  responses)
    if [ "$TOKEN_PROFILE" != "codex" ]; then
      echo "ERROR: --mode responses is only allowed with --profile codex" >&2
      exit 2
    fi
    echo "Testing /v1/responses with admin token"
    response="$({
      curl_with_admin_auth "${PUBLIC_BASE%/}/v1/responses" \
        --connect-timeout 10 \
        --max-time 90 \
        -H "Content-Type: application/json" \
        -H "Accept: text/event-stream" \
        -H "User-Agent: shenxiang-admin-smoke/20260926" \
        -d '{
          "model": "'"${MODEL}"'",
          "instructions": "Reply exactly OK.",
          "input": [{"role":"user","content":[{"type":"input_text","text":"OK?"}]}],
          "stream": true,
          "store": false,
          "max_output_tokens": 256
        }'
    })"
    printf '%s' "$response" | python3 -c '
import json, sys
completed = False
text = []
for line in sys.stdin:
    if not line.startswith("data:"):
        continue
    data = line[5:].strip()
    if not data or data == "[DONE]":
        continue
    event = json.loads(data)
    kind = event.get("type")
    if event.get("error") or kind in ("error", "response.failed", "response.incomplete"):
        raise SystemExit("responses smoke returned an error")
    if kind == "response.output_text.delta":
        text.append(event["delta"])
    if kind == "response.completed":
        response = event["response"]
        if response.get("status") != "completed" or response.get("error"):
            raise SystemExit("responses smoke returned an unsuccessful completion")
        completed = True
if not completed:
    raise SystemExit("responses smoke ended before completion")
if "".join(text).strip().upper() != "OK":
    raise SystemExit("responses smoke returned no visible OK output")
print("Responses smoke succeeded with visible output and a completed stream")
'
    ;;
esac
