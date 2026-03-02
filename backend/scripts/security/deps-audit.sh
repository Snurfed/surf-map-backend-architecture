#!/usr/bin/env bash
set -euo pipefail

# Project root (three levels up from this script: backend/scripts/security)
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
STAMP="$(date -u "+%Y-%m-%dT%H:%M:%SZ")"

run_audit () {
  local dir="$1"
  echo "=== [$STAMP] Auditing: $dir ==="
  cd "$dir"
  npm audit --production || true
  if [ -f package-lock.json ]; then
    npx -y @osv/lockfile@latest scan package-lock.json || true
  fi
  echo
}

# Back end
run_audit "$ROOT/backend"

# Front end (if exists)
if [ -d "$ROOT/frontend/react-app" ]; then
  run_audit "$ROOT/frontend/react-app"
fi

echo "✅ Dependency audit finished at $STAMP"
