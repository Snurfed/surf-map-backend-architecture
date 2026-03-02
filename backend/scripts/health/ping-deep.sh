#!/usr/bin/env bash
set -euo pipefail

API_BASE="${API_BASE:-http://127.0.0.1:3001}"
URL="${URL:-$API_BASE/healthz/deep}"
SLACK_WEBHOOK_URL="${SLACK_WEBHOOK_URL:-}" # optional

# 8s total timeout, 2 retries
status="$(curl -sS -m 8 --retry 2 --retry-delay 2 -w '%{http_code}' -o /tmp/healthz_deep.json "$URL" || echo "000")"

if [[ "$status" != "200" ]]; then
  msg="❌ HEALTHCHECK FAILED: $URL returned $status at $(date -u "+%Y-%m-%dT%H:%M:%SZ")"
  echo "$msg"
  [[ -n "$SLACK_WEBHOOK_URL" ]] && curl -sS -X POST -H 'Content-type: application/json' \
    --data "{\"text\":\"$msg\"}" "$SLACK_WEBHOOK_URL" > /dev/null || true
  exit 1
fi

# Optional: verify key fields in response
if ! jq -e '.ok == true and (.checks.db == "ok") and (.checks.ffmpeg == "ok")' /tmp/healthz_deep.json >/dev/null 2>&1; then
  msg="⚠️ HEALTHCHECK DEGRADED: $(cat /tmp/healthz_deep.json)"
  echo "$msg"
  [[ -n "$SLACK_WEBHOOK_URL" ]] && curl -sS -X POST -H 'Content-type: application/json' \
    --data "{\"text\":\"$msg\"}" "$SLACK_WEBHOOK_URL" > /dev/null || true
  exit 2
fi

echo "✅ health OK $(date -u "+%Y-%m-%dT%H:%M:%SZ")"
