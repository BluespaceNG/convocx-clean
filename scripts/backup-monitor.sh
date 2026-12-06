#!/usr/bin/env bash
# ============================================
# ConvoCX Backup Monitor
# ============================================
# Runs backup-healthcheck and sends alerts on
# failure via Telegram bot.
#
# Intended to be run via cron every hour.
# Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in the
# environment or in /opt/convox/backups/monitor.env
#
# Usage: bash backup-monitor.sh
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HEALTHCHECK="${SCRIPT_DIR}/backup-healthcheck.sh"
MONITOR_ENV="/opt/convox/backups/monitor.env"
NOTIFY_STATE_FILE="/opt/convox/backups/.last_alert_state"

if [ -f "$MONITOR_ENV" ]; then
    set -a
    source "$MONITOR_ENV"
    set +a
fi

THRESHOLD_HOURS="${BACKUP_THRESHOLD_HOURS:-26}"

RED='\033[0;31m'
GREEN='\033[0;32m'
NC='\033[0m'

send_telegram() {
    local message="$1"

    if [ -z "${TELEGRAM_BOT_TOKEN:-}" ] || [ -z "${TELEGRAM_CHAT_ID:-}" ]; then
        echo "  Telegram not configured. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to enable."
        return 1
    fi

    local hostname
    hostname=$(hostname)
    local timestamp
    timestamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)

    local text
    text="*ConvoCX Backup Alert*
Host: ${hostname}
Time: ${timestamp}

${message}"

    python3 -c "
import sys, json
payload = {
    'chat_id': sys.argv[1],
    'text': sys.argv[2],
    'parse_mode': 'Markdown'
}
print(json.dumps(payload))
" "${TELEGRAM_CHAT_ID}" "${text}" | \
    curl -s -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
        -H "Content-Type: application/json" \
        -d @- > /dev/null 2>&1 || true
}

CURRENT_STATE="unknown"

RESULT=$("$HEALTHCHECK" --json "$THRESHOLD_HOURS" 2>/dev/null) || {
    EXIT_CODE=$?
    if [ $EXIT_CODE -eq 2 ]; then
        CURRENT_STATE="critical"
    else
        CURRENT_STATE="stale"
    fi
}

if [ -n "${RESULT:-}" ]; then
    STATUS=$(echo "$RESULT" | python3 -c "import sys,json; print(json.load(sys.stdin)['status'])" 2>/dev/null || echo "error")
    AGE_HOURS=$(echo "$RESULT" | python3 -c "import sys,json; print(json.load(sys.stdin).get('last_backup_age_hours','-'))" 2>/dev/null || echo "-")

    if [ "$STATUS" = "ok" ]; then
        CURRENT_STATE="ok"
    elif [ "$STATUS" = "missing" ]; then
        CURRENT_STATE="critical"
    else
        CURRENT_STATE="stale"
    fi
fi

PREVIOUS_STATE="unknown"
if [ -f "$NOTIFY_STATE_FILE" ]; then
    PREVIOUS_STATE=$(cat "$NOTIFY_STATE_FILE")
fi

if [ "$CURRENT_STATE" != "ok" ] && [ "$CURRENT_STATE" != "$PREVIOUS_STATE" ]; then
    echo "Backup state changed: ${PREVIOUS_STATE} -> ${CURRENT_STATE}"

    if [ "$CURRENT_STATE" = "critical" ]; then
        echo -e "${RED}[CRITICAL]${NC} No backup found or status file missing."
        send_telegram "CRITICAL: ConvoCX database backup is *MISSING*. No backup files or status found. Check the production server immediately."
    elif [ "$CURRENT_STATE" = "stale" ]; then
        echo -e "${RED}[WARN]${NC} Backup is stale (>${THRESHOLD_HOURS}h since last success)."
        send_telegram "WARNING: ConvoCX database backup is *STALE*. Last successful backup was more than ${THRESHOLD_HOURS} hours ago (actual: ~${AGE_HOURS}h)."
    fi

    echo "$CURRENT_STATE" > "$NOTIFY_STATE_FILE"
elif [ "$CURRENT_STATE" = "ok" ] && [ "$PREVIOUS_STATE" != "ok" ]; then
    echo -e "${GREEN}[RECOVERED]${NC} Backup has recovered."
    send_telegram "RECOVERED: ConvoCX database backup has recovered. Backups are running normally again."
    echo "$CURRENT_STATE" > "$NOTIFY_STATE_FILE"
else
    echo "Backup state unchanged: ${CURRENT_STATE} (no new alert)"
fi

if [ "$CURRENT_STATE" = "ok" ]; then
    echo -e "${GREEN}[OK]${NC} Backup status: ${CURRENT_STATE}"
    exit 0
else
    exit 1
fi
