#!/usr/bin/env bash
set -euo pipefail

STAMP="$(date -u "+%Y-%m-%dT%H:%M:%SZ")"
LOG="/tmp/snurfed-db-backup.$STAMP.log"

if ./scripts/db/backup.sh >"$LOG" 2>&1; then
  echo "✅ Backup OK"
else
  echo "❌ Backup FAILED — see $LOG"
  if [[ -n "${SLACK_WEBHOOK_URL:-}" ]]; then
    msg="❌ Snurfed DB Backup FAILED at $STAMP\nHost: $(hostname)\nLog: $LOG"
    curl -sS -X POST -H 'Content-type: application/json' \
      --data "{\"text\":\"${msg//\"/\\\"}\"}" "$SLACK_WEBHOOK_URL" >/dev/null || true
  fi
  exit 1
fi
