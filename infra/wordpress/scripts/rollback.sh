#!/bin/bash
# ============================================
# WordPress Rollback Script
# ============================================
# Restores WordPress from a backup.
#
# Usage: bash rollback.sh <backup-date>
# Example: bash rollback.sh 20260518_020000
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$INFRA_DIR/wordpress/.env"
BACKUP_DIR="$INFRA_DIR/wordpress/backup"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

# Load environment
if [ -f "$ENV_FILE" ]; then
    set -a
    source "$ENV_FILE"
    set +a
fi

BACKUP_DATE="${1:-}"

if [ -z "$BACKUP_DATE" ]; then
    log_error "Usage: bash rollback.sh <backup-date>"
    echo ""
    log_info "Available backups:"
    ls -la "$BACKUP_DIR/database/" 2>/dev/null | grep ".sql.gz" || echo "  No database backups found"
    echo ""
    ls -la "$BACKUP_DIR/full/" 2>/dev/null | grep ".tar.gz" || echo "  No full backups found"
    exit 1
fi

DB_CONTAINER="wp-prod-db"
DB_NAME="${WP_DB_NAME:-wordpress}"
DB_ROOT_PASSWORD="${WP_DB_ROOT_PASSWORD}"

# ============================================
# Confirm rollback
# ============================================
log_warn "============================================"
log_warn "ROLLBACK WARNING"
log_warn "============================================"
log_warn "This will restore the site to backup: $BACKUP_DATE"
log_warn "All changes since this backup will be LOST."
echo ""

# ============================================
# Create pre-rollback backup
# ============================================
log_info "Creating pre-rollback backup of current state..."
CURRENT_BACKUP="pre_rollback_$(date +%Y%m%d_%H%M%S)"
mkdir -p "$BACKUP_DIR/database"

docker exec "$DB_CONTAINER" mysqldump \
    -u root \
    -p"${DB_ROOT_PASSWORD}" \
    --single-transaction \
    "$DB_NAME" | gzip > "$BACKUP_DIR/database/wp_${DB_NAME}_${CURRENT_BACKUP}.sql.gz"

log_info "Pre-rollback backup saved: $CURRENT_BACKUP"

# ============================================
# Restore database
# ============================================
DB_BACKUP="$BACKUP_DIR/database/wp_${DB_NAME}_${BACKUP_DATE}.sql.gz"

if [ ! -f "$DB_BACKUP" ]; then
    log_error "Database backup not found: $DB_BACKUP"
    exit 1
fi

log_info "Restoring database from: $DB_BACKUP"
docker exec -i "$DB_CONTAINER" sh -c "mysql -u root -p'${DB_ROOT_PASSWORD}' ${DB_NAME}" < <(gunzip -c "$DB_BACKUP")

log_info "Database restored successfully"

# ============================================
# Restore uploads (if full backup available)
# ============================================
FULL_BACKUP="$BACKUP_DIR/full/wp_full_${BACKUP_DATE}.tar.gz"

if [ -f "$FULL_BACKUP" ]; then
    log_info "Restoring full site from: $FULL_BACKUP"

    WP_DATA_PATH=$(docker inspect wp-prod-php --format '{{range .Mounts}}{{if eq .Destination "/var/www/html"}}{{.Source}}{{end}}{{end}}' 2>/dev/null || echo "")

    if [ -n "$WP_DATA_PATH" ]; then
        # Backup current uploads first
        if [ -d "$WP_DATA_PATH/wp-content/uploads" ]; then
            mv "$WP_DATA_PATH/wp-content/uploads" "$WP_DATA_PATH/wp-content/uploads.pre_rollback"
        fi

        # Extract full backup
        tar -xzf "$FULL_BACKUP" -C "$WP_DATA_PATH" # skylos: ignore[SKY-D215] backup path is an explicit operator CLI argument

        log_info "Full site restored"
    fi
else
    log_warn "No full backup found for $BACKUP_DATE, skipping file restore"
    log_info "To restore uploads, copy from: $BACKUP_DIR/uploads/"
fi

# ============================================
# Restart services
# ============================================
log_info "Restarting WordPress services..."
docker restart wp-prod-php wp-prod-nginx 2>/dev/null || true

sleep 5

# ============================================
# Verify
# ============================================
log_info "Verifying restoration..."
if docker exec wp-prod-php sh -c 'curl -sf http://localhost:9000/ >/dev/null 2>&1'; then
    log_info "WordPress is responding"
else
    log_warn "WordPress may need more time to start. Check with: docker compose ps"
fi

echo ""
log_info "============================================"
log_info "Rollback Complete"
log_info "============================================"
log_info "Restored from: $BACKUP_DATE"
log_info "Pre-rollback backup: $CURRENT_BACKUP"
echo ""
log_warn "Verify the site is working correctly at: https://${WP_DOMAIN}"
log_warn "If something is wrong, you can rollback again using: $CURRENT_BACKUP"
echo ""
