#!/bin/bash
# ============================================
# WordPress Backup Script
# ============================================
# Creates daily incremental and weekly full backups.
# Run via cron for automation.
#
# Daily:   database dump + new/modified uploads
# Weekly:  full site archive (code + uploads + database)
#
# Usage: bash backup.sh [daily|weekly]
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$INFRA_DIR/wordpress/.env"
BACKUP_DIR="$INFRA_DIR/wordpress/backup"
DATE=$(date +%Y%m%d_%H%M%S)
DAY_OF_WEEK=$(date +%u)  # 1=Monday, 7=Sunday

# Load environment
if [ -f "$ENV_FILE" ]; then
    set -a
    source "$ENV_FILE"
    set +a
fi

DB_CONTAINER="wp-prod-db"
DB_NAME="${WP_DB_NAME:-wordpress}"
DB_USER="${WP_DB_USER:-wordpress}"
DB_PASSWORD="${WP_DB_PASSWORD}"
DB_ROOT_PASSWORD="${WP_DB_ROOT_PASSWORD}"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

BACKUP_TYPE="${1:-daily}"

# Auto-detect weekly on Sundays
if [ "$BACKUP_TYPE" = "auto" ]; then
    if [ "$DAY_OF_WEEK" -eq 7 ]; then
        BACKUP_TYPE="weekly"
    else
        BACKUP_TYPE="daily"
    fi
fi

log_info "Starting $BACKUP_TYPE backup ($DATE)..."

# ============================================
# Create backup directories
# ============================================
mkdir -p "$BACKUP_DIR"/{database,uploads,full,logs}

# ============================================
# Database Backup
# ============================================
log_info "Backing up database..."
DB_BACKUP_FILE="$BACKUP_DIR/database/wp_${DB_NAME}_${DATE}.sql.gz"

docker exec "$DB_CONTAINER" mysqldump \
    -u root \
    -p"${DB_ROOT_PASSWORD}" \
    --single-transaction \
    --routines \
    --triggers \
    --events \
    "$DB_NAME" | gzip > "$DB_BACKUP_FILE"

DB_SIZE=$(du -h "$DB_BACKUP_FILE" | cut -f1)
log_info "Database backup complete: $DB_SIZE"

# Verify backup
if ! gzip -t "$DB_BACKUP_FILE" 2>/dev/null; then
    log_error "Database backup verification failed!"
    exit 1
fi

# ============================================
# Uploads Backup
# ============================================
log_info "Backing up uploads..."
UPLOADS_BACKUP_FILE="$BACKUP_DIR/uploads/wp_uploads_${DATE}.tar.gz"

# Get WordPress data volume path
WP_DATA_PATH=$(docker inspect wp-prod-php --format '{{range .Mounts}}{{if eq .Destination "/var/www/html"}}{{.Source}}{{end}}{{end}}' 2>/dev/null || echo "")

if [ -n "$WP_DATA_PATH" ] && [ -d "$WP_DATA_PATH/wp-content/uploads" ]; then
    if [ "$BACKUP_TYPE" = "daily" ]; then
        # Incremental: only files modified in last 24 hours
        tar -czf "$UPLOADS_BACKUP_FILE" \
            -C "$WP_DATA_PATH" \
            --newer-mtime="24 hours ago" \
            wp-content/uploads/ 2>/dev/null || true
    else
        # Full backup
        tar -czf "$UPLOADS_BACKUP_FILE" \
            -C "$WP_DATA_PATH" \
            wp-content/uploads/
    fi

    UPLOADS_SIZE=$(du -h "$UPLOADS_BACKUP_FILE" | cut -f1)
    log_info "Uploads backup complete: $UPLOADS_SIZE"
else
    log_warn "Could not find uploads directory, skipping"
fi

# ============================================
# Full Site Backup (weekly only)
# ============================================
if [ "$BACKUP_TYPE" = "weekly" ]; then
    log_info "Creating full site backup..."
    FULL_BACKUP_FILE="$BACKUP_DIR/full/wp_full_${DATE}.tar.gz"

    if [ -n "$WP_DATA_PATH" ] && [ -d "$WP_DATA_PATH" ]; then
        tar -czf "$FULL_BACKUP_FILE" \
            -C "$WP_DATA_PATH" \
            . 2>/dev/null || true

        FULL_SIZE=$(du -h "$FULL_BACKUP_FILE" | cut -f1)
        log_info "Full backup complete: $FULL_SIZE"
    fi
fi

# ============================================
# Cleanup Old Backups
# ============================================
log_info "Cleaning up old backups..."

# Keep 30 days of daily database backups
find "$BACKUP_DIR/database" -name "*.sql.gz" -mtime +30 -delete 2>/dev/null || true

# Keep 30 days of daily uploads backups
find "$BACKUP_DIR/uploads" -name "*.tar.gz" -mtime +30 -delete 2>/dev/null || true

# Keep 4 weeks of full backups
find "$BACKUP_DIR/full" -name "*.tar.gz" -mtime +28 -delete 2>/dev/null || true

# ============================================
# Backup Log
# ============================================
LOG_FILE="$BACKUP_DIR/logs/backup_${DATE}.log"
{
    echo "Backup completed: $DATE"
    echo "Type: $BACKUP_TYPE"
    echo "Database: $DB_BACKUP_FILE ($DB_SIZE)"
    echo "Uploads: $UPLOADS_BACKUP_FILE ($UPLOADS_SIZE)"
    [ "$BACKUP_TYPE" = "weekly" ] && echo "Full: $FULL_BACKUP_FILE ($FULL_SIZE)"
    echo ""
    echo "Disk usage:"
    du -sh "$BACKUP_DIR"/*
} > "$LOG_FILE"

log_info "Backup log: $LOG_FILE"

# ============================================
# Summary
# ============================================
echo ""
log_info "============================================"
log_info "Backup Complete ($BACKUP_TYPE)"
log_info "============================================"
log_info "Database: $DB_BACKUP_FILE"
log_info "Uploads: $UPLOADS_BACKUP_FILE"
[ "$BACKUP_TYPE" = "weekly" ] && log_info "Full site: $FULL_BACKUP_FILE"
log_info "Total backup size: $(du -sh "$BACKUP_DIR" | cut -f1)"
echo ""
