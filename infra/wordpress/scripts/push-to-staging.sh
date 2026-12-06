#!/bin/bash
# ============================================
# Push Production to Staging
# ============================================
# Syncs production WordPress data to staging
# for testing changes before going live.
#
# Usage: bash push-to-staging.sh
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$INFRA_DIR/wordpress/.env"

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

log_info "Pushing production to staging..."

# ============================================
# Verify staging is running
# ============================================
if ! docker ps --filter "name=wp-staging-php" --format "{{.Names}}" | grep -q "wp-staging-php"; then
    log_error "Staging is not running. Start it first:"
    log_error "  cd $INFRA_DIR/wordpress"
    log_error "  docker compose --env-file .env --profile staging up -d"
    exit 1
fi

# ============================================
# Backup staging database first
# ============================================
log_info "Backing up current staging database..."
STAGING_BACKUP="wp_staging_pre_push_$(date +%Y%m%d_%H%M%S).sql.gz"
docker exec wp-staging-db mysqldump \
    -u root \
    -p"${WP_STAGING_DB_ROOT_PASSWORD}" \
    "${WP_STAGING_DB_NAME}" | gzip > "/tmp/$STAGING_BACKUP"

log_info "Staging backup saved: /tmp/$STAGING_BACKUP"

# ============================================
# Dump production database
# ============================================
log_info "Dumping production database..."
PROD_DUMP="/tmp/wp_prod_$(date +%Y%m%d_%H%M%S).sql"

docker exec wp-prod-db mysqldump \
    -u root \
    -p"${WP_DB_ROOT_PASSWORD}" \
    --single-transaction \
    "${WP_DB_NAME}" > "$PROD_DUMP"

# ============================================
# Update URLs for staging
# ============================================
log_info "Updating URLs for staging environment..."
PROD_URL="https://${WP_DOMAIN}"
STAGING_URL="https://${WP_STAGING_DOMAIN}"

sed -i "s|${PROD_URL}|${STAGING_URL}|g" "$PROD_DUMP"
sed -i "s|${WP_DOMAIN}|${WP_STAGING_DOMAIN}|g" "$PROD_DUMP"

# ============================================
# Import to staging database
# ============================================
log_info "Importing to staging database..."
docker exec -i wp-staging-db mysql \
    -u root \
    -p"${WP_STAGING_DB_ROOT_PASSWORD}" \
    "${WP_STAGING_DB_NAME}" < "$PROD_DUMP"

log_info "Database synced successfully"

# ============================================
# Sync uploads (production to staging)
# ============================================
log_info "Syncing uploads to staging..."
PROD_DATA_PATH=$(docker inspect wp-prod-php --format '{{range .Mounts}}{{if eq .Destination "/var/www/html"}}{{.Source}}{{end}}{{end}}' 2>/dev/null || echo "")
STAGING_DATA_PATH=$(docker inspect wp-staging-php --format '{{range .Mounts}}{{if eq .Destination "/var/www/html"}}{{.Source}}{{end}}{{end}}' 2>/dev/null || echo "")

if [ -n "$PROD_DATA_PATH" ] && [ -n "$STAGING_DATA_PATH" ]; then
    rsync -avz --delete \
        "$PROD_DATA_PATH/wp-content/uploads/" \
        "$STAGING_DATA_PATH/wp-content/uploads/"
    log_info "Uploads synced"
else
    log_warn "Could not resolve data paths for upload sync"
fi

# ============================================
# Fix staging permissions
# ============================================
log_info "Fixing staging file permissions..."
docker exec wp-staging-php sh -c 'chown -R www-data:www-data /var/www/html/wp-content 2>/dev/null || true'

# ============================================
# Cleanup
# ============================================
rm -f "$PROD_DUMP"

echo ""
log_info "============================================"
log_info "Production → Staging Sync Complete"
log_info "============================================"
log_info "Staging URL: $STAGING_URL"
log_info "Staging is protected by basic auth"
echo ""
log_warn "Remember:"
echo "  - Staging has basic auth enabled"
echo "  - Search URLs have been updated to staging domain"
echo "  - Staging backup: /tmp/$STAGING_BACKUP"
echo ""
