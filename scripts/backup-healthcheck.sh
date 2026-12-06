#!/usr/bin/env bash
# ============================================
# ConvoCX Backup Health Check
# ============================================
# Checks that the last backup is within the
# expected window. Returns:
#   0 - Backup is fresh (within threshold)
#   1 - Backup is stale or missing
#   2 - Critical: no backup found or status file missing
#
# Usage:
#   bash backup-healthcheck.sh              # Check with default 26h threshold
#   bash backup-healthcheck.sh <hours>      # Custom threshold in hours
#   bash backup-healthcheck.sh --json       # Output JSON for monitoring systems
# ============================================

set -euo pipefail

STATUS_DIR="/opt/convox/backups"
STATUS_FILE="${STATUS_DIR}/last_backup_status"
BACKUP_DIR="${CONVOX_BACKUP_DIR:-/opt/convox/backups/archives}"
THRESHOLD_HOURS="${1:-26}"
JSON_OUTPUT=false

if [ "${1:-}" = "--json" ]; then
    JSON_OUTPUT=true
    THRESHOLD_HOURS="${2:-26}"
fi

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

calc_age_hours() {
    local diff=$(( $1 - $2 ))
    if command -v bc &>/dev/null; then
        echo "scale=1; $diff / 3600" | bc 2>/dev/null || echo "$(( diff / 3600 ))"
    elif command -v awk &>/dev/null; then
        awk "BEGIN { printf \"%.1f\", $diff / 3600 }" 2>/dev/null || echo "$(( diff / 3600 ))"
    else
        echo "$(( diff / 3600 ))"
    fi
}

gt_float() {
    local a="$1" b="$2"
    if command -v bc &>/dev/null; then
        [ "$(echo "$a > $b" | bc 2>/dev/null || echo 0)" = "1" ]
    elif command -v awk &>/dev/null; then
        awk "BEGIN { exit ($a > $b) ? 0 : 1 }" 2>/dev/null
    else
        [ "${a%.*}" -gt "${b%.*}" ] 2>/dev/null
    fi
}

get_latest_backup_file() {
    ls -t "${BACKUP_DIR}"/convox_backup_*.tar.gz 2>/dev/null | head -1
}

get_latest_backup_age_hours() {
    local latest
    latest=$(get_latest_backup_file)
    if [ -z "$latest" ]; then
        echo "-1"
        return
    fi
    local now file_mtime
    now=$(date +%s)
    file_mtime=$(stat -c %Y "$latest" 2>/dev/null || stat -f %m "$latest" 2>/dev/null || echo "0")
    if [ "$file_mtime" = "0" ]; then
        echo "-1"
        return
    fi
    calc_age_hours "$now" "$file_mtime"
}

get_status_timestamp() {
    if [ -f "$STATUS_FILE" ]; then
        local ts
        ts=$(head -1 "$STATUS_FILE" 2>/dev/null || echo "")
        if [[ "$ts" =~ ^[0-9]+$ ]]; then
            echo "$ts"
            return
        fi
    fi
    echo "0"
}

output_json() {
    local status_ts
    status_ts=$(get_status_timestamp)
    local age_hours
    age_hours=$(get_latest_backup_age_hours)
    local latest_file
    latest_file=$(get_latest_backup_file)
    local status="ok"
    local exit_code=0

    if [ "$status_ts" = "0" ] && [ "$age_hours" = "-1" ]; then
        status="missing"
        exit_code=2
    elif [ "$status_ts" = "0" ]; then
        status="stale"
        exit_code=1
    else
        local now age
        now=$(date +%s)
        age=$(calc_age_hours "$now" "$status_ts")
        if gt_float "$age" "$THRESHOLD_HOURS"; then
            status="stale"
            exit_code=1
        fi
    fi

    cat << EOF
{
  "status": "${status}",
  "threshold_hours": ${THRESHOLD_HOURS},
  "last_backup_age_hours": ${age_hours:-null},
  "last_status_timestamp": $( [ "$status_ts" != "0" ] && echo "$status_ts" || echo "null"),
  "latest_backup_file": $( [ -n "$latest_file" ] && echo "\"$(basename "$latest_file")\"" || echo "null"),
  "backup_directory": "${BACKUP_DIR}",
  "timestamp": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
    return $exit_code
}

if [ "$JSON_OUTPUT" = true ]; then
    output_json
    exit $?
fi

echo "=== ConvoCX Backup Health Check ==="
echo "Threshold: ${THRESHOLD_HOURS}h"
echo ""

STATUS_TS=$(get_status_timestamp)
LATEST_FILE=$(get_latest_backup_file)
NOW=$(date +%s)

if [ -z "$LATEST_FILE" ]; then
    echo -e "${RED}[CRITICAL]${NC} No backup files found in ${BACKUP_DIR}/"
    echo "  No convox_backup_*.tar.gz files exist."
    exit 2
fi

FILE_AGE_HOURS=$(get_latest_backup_age_hours)
FILE_SIZE=$(du -h "$LATEST_FILE" | cut -f1)

echo -e "Latest backup file:  ${GREEN}$(basename "$LATEST_FILE")${NC}"
echo -e "File age:            ${FILE_AGE_HOURS}h"
echo -e "File size:           ${FILE_SIZE}"

if [ "$STATUS_TS" != "0" ]; then
    STATUS_AGE=$(calc_age_hours "$NOW" "$STATUS_TS")
    STATUS_DATE=$(date -d "@${STATUS_TS}" -u +"%Y-%m-%d %H:%M UTC" 2>/dev/null || date -u -r "${STATUS_TS}" +"%Y-%m-%d %H:%M UTC" 2>/dev/null || echo "unknown")
    echo -e "Last success status: ${STATUS_DATE} (${STATUS_AGE}h ago)"
else
    echo -e "Last success status: ${YELLOW}no status file found${NC}"
fi

echo ""

if [ "$STATUS_TS" != "0" ]; then
    STATUS_AGE=$(calc_age_hours "$NOW" "$STATUS_TS")
    if gt_float "$STATUS_AGE" "$THRESHOLD_HOURS"; then
        echo -e "${RED}[FAIL]${NC} Backup is stale: last success was ${STATUS_AGE}h ago (threshold: ${THRESHOLD_HOURS}h)"
        exit 1
    else
        echo -e "${GREEN}[OK]${NC} Backup is fresh (${STATUS_AGE}h since last success)"
        exit 0
    fi
elif gt_float "$FILE_AGE_HOURS" "$THRESHOLD_HOURS"; then
    echo -e "${RED}[FAIL]${NC} No confirmed success, and backup file is ${FILE_AGE_HOURS}h old (threshold: ${THRESHOLD_HOURS}h)"
    exit 2
else
    echo -e "${YELLOW}[WARN]${NC} Backup file exists but no success status recorded."
    exit 1
fi
