#!/usr/bin/env bash
set -euo pipefail

STAMP="$(date -u "+%Y-%m-%dT%H:%M:%SZ")"
LOG="/tmp/snurfed-orphans.$STAMP.log"

if node scripts/sweepOrphanUploads.js --days "${ORPHAN_SWEEP_DAYS:-14}" --dry-run --move-to-trash
 >"$LOG" 2>&1; then
  echo "✅ Orphan sweeper OK"
else
  code=$?
  echo "❌ Orphan sweeper FAILED (exit $code) — see $LOG"
  if [[ -n "${SLACK_WEBHOOK_URL:-}" ]]; then
    msg="❌ Snurfed Orphan Sweeper FAILED at $STAMP\nExit: $code\nLog: $LOG"
    curl -sS -X POST -H 'Content-type: application/json' \
      --data "{\"text\":\"${msg//\"/\\\"}\"}" "$SLACK_WEBHOOK_URL" >/dev/null || true
  fi
  exit $code
fi
