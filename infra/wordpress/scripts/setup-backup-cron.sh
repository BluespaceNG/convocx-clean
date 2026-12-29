#!/bin/bash
# ============================================
# Setup Backup Cron Job
# ============================================
# Installs automated backup cron jobs.
#
# Usage: sudo bash setup-backup-cron.sh
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

RED='\033[0;31m'
GREEN='\033[0;32m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

if [ "$EUID" -ne 0 ]; then
    log_error "This script must be run as root (use sudo)"
    exit 1
fi

# Create cron job
CRON_JOB="0 2 * * * ${SCRIPT_DIR}/backup.sh auto >> ${SCRIPT_DIR}/../backup/logs/cron.log 2>&1"

# Check if already installed
if crontab -l 2>/dev/null | grep -q "backup.sh"; then
    log_info "Backup cron job already installed"
    crontab -l | grep "backup.sh" # skylos: ignore[SKY-D339] backup cron setup script reads crontab
else
    (crontab -l 2>/dev/null; echo "$CRON_JOB") | crontab - # skylos: ignore[SKY-D339] backup cron setup script installs schedule
    log_info "Backup cron job installed: runs daily at 2:00 AM"
    log_info "  - Daily backups: database + incremental uploads"
    log_info "  - Weekly full backups: every Sunday"
fi

echo ""
log_info "Current cron schedule:"
crontab -l | grep -v "^#" | grep -v "^$" # skylos: ignore[SKY-D339] backup cron setup script displays schedule
