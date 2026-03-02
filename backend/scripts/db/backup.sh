#!/usr/bin/env bash
set -euo pipefail

# Uses DATABASE_URL if set, otherwise falls back to local defaults.
# Output: ./backups/surf_app_db-YYYYMMDD-HHMMSS.sql.gz
STAMP="$(date -u "+%Y%m%d-%H%M%S")"
OUT_DIR="${OUT_DIR:-./backups}"
DB_URL="${DATABASE_URL:-}"
FILE="$OUT_DIR/surf_app_db-$STAMP.sql.gz"

mkdir -p "$OUT_DIR"

if [[ -n "$DB_URL" ]]; then
  # URL mode
  pg_dump "$DB_URL" | gzip -9 > "$FILE"
else
  # Local socket/host mode (customize if your DB creds differ)
  DB_NAME="${PGDATABASE:-surf_app_db}"
  pg_dump "$DB_NAME" | gzip -9 > "$FILE"
fi

# Keep 30 days of backups
find "$OUT_DIR" -name "surf_app_db-*.sql.gz" -type f -mtime +30 -delete

echo "✅ Backup written: $FILE"
