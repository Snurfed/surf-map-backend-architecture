#!/usr/bin/env bash
set -euo pipefail
# Restores the most recent ./backups/*.sql.gz into a throwaway DB, runs a smoke query, then drops it.

DBNAME_TMP="surf_app_db_restore_smoke"
LATEST=$(ls -1t ./backups/surf_app_db-*.sql.gz | head -n 1 || true)

if [[ -z "${LATEST}" ]]; then
  echo "❌ No backup files found in ./backups"; exit 1
fi

echo "🔁 Using backup: ${LATEST}"

# Drop/create scratch DB
dropdb --if-exists "${DBNAME_TMP}" || true
createdb "${DBNAME_TMP}"

# Restore
gunzip -c "${LATEST}" | psql -d "${DBNAME_TMP}"

# Smoke checks (adapt tables if yours differ)
psql -d "${DBNAME_TMP}" -c "SELECT count(*) AS users FROM public.users;"
psql -d "${DBNAME_TMP}" -c "SELECT count(*) AS videos FROM public.videos LIMIT 1;"

# Cleanup
dropdb "${DBNAME_TMP}"
echo "✅ Restore smoke test passed"
