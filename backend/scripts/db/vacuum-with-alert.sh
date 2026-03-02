#!/usr/bin/env bash
set -euo pipefail

STAMP="$(date -u "+%Y-%m-%dT%H:%M:%SZ")"
LOG="/tmp/snurfed-db-vacuum.$STAMP.log"

if psql -d surf_app_db -f scripts/db/vacuum_analyze.sql >"$LOG" 2>&1; then
  echo "✅ VACUUM/ANALYZE OK"
else
  code=$?
  echo "❌ VACUUM/ANALYZE FAILED (exit $code) — see $LOG"
  if [[ -n "${SLACK_WEBHOOK_URL:-}" ]]; then
    msg="❌ Snurfed VACUUM/ANALYZE FAILED at $STAMP\nExit: $code\nLog: $LOG"
    curl -sS -X POST -H 'Content-type: application/json' \
      --data "{\"text\":\"${msg//\"/\\\"}\"}" "$SLACK_WEBHOOK_URL" >/dev/null || true
  fi
  exit $code
fi
