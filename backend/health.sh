#!/usr/bin/env bash
# health.sh — quick backend/worker/redis health sweep for Snurfed
# macOS-friendly; avoids hanging on pm2 logs

set -Eeuo pipefail

# ---------- config (override via env) ----------
BASE_URL="${BASE_URL:-http://127.0.0.1:3001}"
: "${REDIS_URL:?Set REDIS_URL env var first}"
API_APP="${API_APP:-snurfed-api}"
MEDIA_APP="${MEDIA_APP:-snurfed-media}"
LINES="${LINES:-30}"

# ---------- tiny helpers ----------
ce() { command -v "$1" >/dev/null 2>&1; } # command exists
sec() { printf "\n\033[1m%s\033[0m\n" "$1"; }           # bold section
ok()  { printf "✅ %s\n" "$1"; }
warn(){ printf "⚠️  %s\n" "$1"; }
err() { printf "❌ %s\n" "$1"; }

jq_json() {
  if ce jq; then jq .; else cat; fi
}

pm2_cmd() {
  if ce pm2; then pm2 "$@"
  elif ce npx; then npx pm2 "$@"
  else
    err "pm2 is not installed (npm i -g pm2)"; return 127
  fi
}

redis_cli() {
  if ce redis-cli; then
    # If redis-cli supports -u, use it; else fallback to host/port
    if redis-cli -h 127.0.0.1 -p 6379 ping >/dev/null 2>&1; then
      # parse host/port from REDIS_URL (very basic)
      host="${REDIS_URL#*://}"; host="${host%%:*}"
      port="${REDIS_URL##*:}";   port="${port%%/*}"
      redis-cli -h "${host:-127.0.0.1}" -p "${port:-6379}" "$@"
    else
      # try URI form (newer redis-cli)
      redis-cli -u "$REDIS_URL" "$@"
    fi
  else
    return 127
  fi
}

# ---------- begin ----------
printf "\n\033[1mSnurfed backend health — %s\033[0m\n" "$(date '+%F %T')"
printf "BASE_URL=%s | REDIS_URL=%s | LINES=%s\n" "$BASE_URL" "$REDIS_URL" "$LINES"

# Versions (quick context)
if ce node; then printf "Node: %s\n" "$(node -v)"; fi
if ce ffmpeg; then printf "FFmpeg: %s\n" "$(ffmpeg -version 2>/dev/null | head -n1)"; fi
if ce ffprobe; then printf "FFprobe: %s\n" "$(ffprobe -version 2>/dev/null | head -n1)"; fi

# ---------- PM2 ----------
sec "🔍 Checking PM2 Processes"
if pm2_cmd status >/dev/null 2>&1; then
  pm2_cmd status || true
  ok "PM2 reachable"
else
  err "PM2 not reachable"
fi

# ---------- Redis ----------
sec "📡 Checking Redis"
if redis_cli ping >/dev/null 2>&1; then
  printf "PING -> %s\n" "$(redis_cli ping 2>/dev/null || echo FAIL)"
  ok "Redis responding"
  printf "\n🧠 Redis Info (quick)\n"
  redis_cli info server 2>/dev/null | grep -E 'redis_version|process_id|uptime_in_seconds' || true
  redis_cli info clients 2>/dev/null | grep connected_clients || true
else
  err "Redis NOT responding"
  warn "Make sure redis-server is running (brew services start redis)"
fi

# ---------- API health ----------
sec "🩺 API Health"
if ce curl; then
  printf "GET %s/healthz\n" "$BASE_URL"
  curl -sS "$BASE_URL/healthz" | jq_json || true

  printf "\nGET %s/api/healthz\n" "$BASE_URL"
  curl -sS "$BASE_URL/api/healthz" | jq_json || true

  printf "\n📦 Queue Status (%s/api/queuez)\n" "$BASE_URL"
  curl -sS "$BASE_URL/api/queuez" | jq_json || true
else
  err "curl is not installed"
fi

# ---------- Disk space & uploads sanity ----------
sec "💽 Disk & Uploads sanity"
if ce df; then df -h . | awk 'NR==1 || NR==2'; fi
if [ -d "./uploads" ]; then
  printf "uploads/: "; ls -1 ./uploads 2>/dev/null | wc -l | awk '{print $1 " items"}'
else
  warn "uploads/ directory not found in this folder"
fi

# ---------- PM2 recent logs (non-streaming) ----------
sec "📄 PM2 Logs (last ${LINES} lines, no stream)"
if pm2_cmd logs "$API_APP" --lines "$LINES" --nostream >/dev/null 2>&1; then
  printf "\n— %s —\n" "$API_APP"
  pm2_cmd logs "$API_APP" --lines "$LINES" --nostream || true
else
  warn "Could not show logs for ${API_APP}"
fi

if pm2_cmd logs "$MEDIA_APP" --lines "$LINES" --nostream >/dev/null 2>&1; then
  printf "\n— %s —\n" "$MEDIA_APP"
  pm2_cmd logs "$MEDIA_APP" --lines "$LINES" --nostream || true
else
  warn "Could not show logs for ${MEDIA_APP}"
fi

# ---------- Final summary ----------
sec "✅ Summary"
printf "• PM2: "; pm2_cmd ping >/dev/null 2>&1 && ok "alive" || err "not responding"
printf "• Redis: "
if redis_cli ping >/dev/null 2>&1; then ok "alive"; else err "not responding"; fi
printf "• API %s/healthz: " "$BASE_URL"
if curl -sf "$BASE_URL/healthz" >/dev/null 2>&1; then ok "ok"; else err "fail"; fi
printf "• Queue: See counters above (waiting/active/completed/failed)\n"

printf "\nDone.\n"
