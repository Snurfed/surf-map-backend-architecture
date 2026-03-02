#!/usr/bin/env bash
set -euo pipefail

# macOS-only: checks Apple code-signing certs & provisioning profiles for upcoming expiry
# Output is human-readable; exits 1 if anything expires within 30 days.

DAYS_WARN=${DAYS_WARN:-30}
WARN_TS=$(date -v+${DAYS_WARN}d +%s 2>/dev/null || date -u -d "+${DAYS_WARN} days" +%s)

echo "🔎 Checking Apple signing identities (Keychain)…"
security find-identity -p codesigning -v 2>/dev/null | sed 's/^/  /'

EXIT=0

echo
echo "🔎 Checking provisioning profiles in ~/Library/MobileDevice/Provisioning Profiles…"
PP_DIR="$HOME/Library/MobileDevice/Provisioning Profiles"
if [[ ! -d "$PP_DIR" ]]; then
  echo "  (No provisioning profiles folder found)"
else
  shopt -s nullglob
  for pp in "$PP_DIR"/*.mobileprovision; do
    # Parse the profile as plist
    XML="$(security cms -D -i "$pp" 2>/dev/null || true)"
    NAME=$(echo "$XML" | /usr/libexec/PlistBuddy -c 'Print :Name' /dev/stdin 2>/dev/null || echo "(unknown)")
    TEAM=$(echo "$XML" | /usr/libexec/PlistBuddy -c 'Print :TeamName' /dev/stdin 2>/dev/null || echo "(unknown)")
    EXP=$(echo "$XML" | /usr/libexec/PlistBuddy -c 'Print :ExpirationDate' /dev/stdin 2>/dev/null || echo "")
    if [[ -z "$EXP" ]]; then
      echo "  • $(basename "$pp"): could not read ExpirationDate"
      continue
    fi

    # Normalize expiration to epoch seconds
    EXP_TS=$(date -j -f "%a %b %d %T %Z %Y" "$EXP" +%s 2>/dev/null || date -d "$EXP" +%s)
    REMAIN=$(( (EXP_TS - $(date +%s)) / 86400 ))

    mark="✅"
    if [[ $EXP_TS -le $WARN_TS ]]; then
      mark="⚠️"
      EXIT=1
    fi
    echo "  $mark $NAME  (Team: $TEAM)"
    echo "     File: $(basename "$pp")"
    echo "     Expires: $EXP  (~${REMAIN} days)"
  done
fi

echo
if [[ $EXIT -eq 0 ]]; then
  echo "✅ No profiles expiring within ${DAYS_WARN} days."
else
  echo "⚠️ One or more profiles expire within ${DAYS_WARN} days."
fi

exit $EXIT
