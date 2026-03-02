#!/usr/bin/env bash
set -euo pipefail

STAMP="$(date -u "+%Y-%m-%dT%H:%M:%SZ")"
LOG="/tmp/snurfed-restore-smoke.$STAMP.log"

if ./scripts/db/restore-smoke.sh >"$LOG" 2>&1; then
  echo "✅ Restore smoke test OK"
else
  code=$?
  echo "❌ Restore smoke FAILED (exit $code) — see $LOG"
  if [[ -n "${SLACK_WEBHOOK_URL:-}" ]]; then
    msg="❌ Snurfed BACKUP RESTORE FAILED at $STAMP\nExit: $code\nLog: $LOG"
    curl -sS -X POST -H 'Content-type: application/json' \
      --data "{\"text\":\"${msg//\"/\\\"}\"}" "$SLACK_WEBHOOK_URL" >/dev/null || true
  fi
  exit $code
fi
