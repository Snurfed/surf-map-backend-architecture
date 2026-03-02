#!/usr/bin/env bash
set -euo pipefail

STAMP="$(date -u "+%Y-%m-%dT%H:%M:%SZ")"
LOG="/tmp/snurfed-hls-verify.$STAMP.log"

if node scripts/integrity/hls-verify.js --limit=5000 >"$LOG" 2>&1; then
  echo "✅ HLS integrity OK"
else
  code=$?
  echo "❌ HLS integrity FAILED (exit $code) — see $LOG"
  if [[ -n "${SLACK_WEBHOOK_URL:-}" ]]; then
    host="$(hostname)"
    # Send first ~3 problem lines if present
    snippet="$(grep -E '^✖ video ' "$LOG" | head -n 3 | sed 's/"/\\"/g')"
    msg="❌ Snurfed HLS/Poster Integrity FAILED at $STAMP\nHost: $host\nExit: $code\n${snippet:+Examples:\n$snippet}\nLog: $LOG"
    curl -sS -X POST -H 'Content-type: application/json' \
      --data "{\"text\":\"${msg//\"/\\\"}\"}" "$SLACK_WEBHOOK_URL" >/dev/null || true
  fi
  exit $code
fi
