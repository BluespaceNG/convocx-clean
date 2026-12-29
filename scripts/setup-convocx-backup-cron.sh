#!/usr/bin/env bash
# ============================================
# ConvoCX Backup Cron Setup
# ============================================
# Installs a daily cron job to run the ConvoCX
# database backup at 2:00 AM UTC.
#
# Usage: sudo bash setup-convocx-backup-cron.sh
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_SCRIPT="${CONVOX_BACKUP_SCRIPT:-${SCRIPT_DIR}/backup.sh}"
BACKUP_DIR="${CONVOX_BACKUP_DIR:-/opt/convox/backups/archives}"
STATUS_DIR="/opt/convox/backups"
STATUS_FILE="${STATUS_DIR}/last_backup_status"
LOG_FILE="${STATUS_DIR}/cron.log"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info()  { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

if [ "$EUID" -ne 0 ]; then
    log_error "This script must be run as root (use sudo)"
    exit 1
fi

if [ ! -f "$BACKUP_SCRIPT" ]; then
    log_error "Backup script not found at $BACKUP_SCRIPT"
    exit 1
fi

mkdir -p "$STATUS_DIR"
mkdir -p "$BACKUP_DIR"

WRAPPER_SCRIPT="${STATUS_DIR}/backup-wrapper.sh"
cat > "$WRAPPER_SCRIPT" << WRAPPER_EOF
#!/usr/bin/env bash
set -euo pipefail

export CONVOX_BACKUP_DIR="${BACKUP_DIR}"
STATUS_DIR="/opt/convox/backups"
STATUS_FILE="\${STATUS_DIR}/last_backup_status"
LOG_FILE="\${STATUS_DIR}/cron.log"

BACKUP_SCRIPT="${BACKUP_SCRIPT}"

{
    echo "=== Backup started at \$(date -u +%Y-%m-%dT%H:%M:%SZ) ==="
    if bash "\$BACKUP_SCRIPT" "\${1:-}" 2>&1; then
        echo "\$(date -u +%s)" > "\$STATUS_FILE"
        echo "Backup succeeded at \$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    else
        echo "BACKUP_FAILED \$(date -u +%s)" > "\$STATUS_FILE"
        echo "Backup FAILED at \$(date -u +%Y-%m-%dT%H:%M:%SZ)"
        exit 1
    fi
    echo "=== Backup finished at \$(date -u +%Y-%m-%dT%H:%M:%SZ) ==="
} >> "\$LOG_FILE" 2>&1
WRAPPER_EOF

chmod +x "$WRAPPER_SCRIPT"

CRON_JOB="0 2 * * * ${WRAPPER_SCRIPT} >> ${STATUS_DIR}/cron.log 2>&1"

if crontab -l 2>/dev/null | grep -q "backup-wrapper.sh"; then
    log_info "Backup cron job already installed."
else
    (crontab -l 2>/dev/null; echo "$CRON_JOB") | crontab - # skylos: ignore[SKY-D339] backup cron setup script installs schedule
    log_info "Backup cron job installed: runs daily at 2:00 AM UTC"
fi

log_info "Wrapper script:    $WRAPPER_SCRIPT"
log_info "Backup archives:   $BACKUP_DIR"
log_info "Status file:       $STATUS_FILE"
log_info "Log file:          $LOG_FILE"
log_info "Backup script:     $BACKUP_SCRIPT"
echo ""
MONITOR_ENV="${STATUS_DIR}/monitor.env"
if [ ! -f "$MONITOR_ENV" ]; then
  cat > "$MONITOR_ENV" << MONEOF
# Backup monitor configuration
# Fill in the values below and remove the leading # to enable each feature.

# Telegram bot token for backup failure alerts (from @BotFather)
# TELEGRAM_BOT_TOKEN=1234567890:ABCdefGHIjklMNOpqrsTUVwxyz

# Telegram chat ID to send alerts to (find via @userinfobot)
# TELEGRAM_CHAT_ID=-1001234567890

# Maximum hours since last successful backup before alerting (default: 26)
# BACKUP_THRESHOLD_HOURS=26
MONEOF
  chmod 600 "$MONITOR_ENV"
  log_info "Monitor env template created: $MONITOR_ENV"
  log_warn "Edit $MONITOR_ENV to configure Telegram alerts"
else
  log_info "Monitor env already exists: $MONITOR_ENV"
fi

echo ""
log_info "To test the backup immediately: sudo bash $WRAPPER_SCRIPT"
log_info "To run with S3 upload:          sudo bash $WRAPPER_SCRIPT s3"
