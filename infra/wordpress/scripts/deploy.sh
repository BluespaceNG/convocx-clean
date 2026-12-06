#!/bin/bash
# ============================================
# WordPress Deployment Script
# ============================================
# Deploys WordPress stack with Docker Compose.
#
# Usage: bash deploy.sh [production|staging]
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
COMPOSE_FILE="$INFRA_DIR/wordpress/docker-compose.yml"
ENV_FILE="$INFRA_DIR/wordpress/.env"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

ENVIRONMENT="${1:-production}"

# ============================================
# Pre-flight Checks
# ============================================
log_info "Deploying WordPress stack ($ENVIRONMENT)..."

if [ ! -f "$ENV_FILE" ]; then
    log_error "Environment file not found: $ENV_FILE"
    log_info "Copy .env.example to .env and fill in values"
    exit 1
fi

if ! command -v docker &>/dev/null; then
    log_error "Docker is not installed"
    exit 1
fi

if ! docker compose version &>/dev/null && ! command -v docker-compose &>/dev/null; then
    log_error "Docker Compose is not installed"
    exit 1
fi

# Check if .env has placeholder passwords
if grep -q "CHANGE_ME" "$ENV_FILE"; then
    log_error "Environment file contains placeholder passwords (CHANGE_ME)"
    log_info "Update all passwords in $ENV_FILE before deploying"
    exit 1
fi

# ============================================
# Create shared network if needed
# ============================================
log_info "Ensuring marketing-stack network exists..."
docker network create marketing-stack 2>/dev/null || true

# ============================================
# Pull latest images
# ============================================
log_info "Pulling latest Docker images..."
cd "$INFRA_DIR/wordpress"

if [ "$ENVIRONMENT" = "staging" ]; then
    docker compose --env-file "$ENV_FILE" pull
else
    docker compose --env-file "$ENV_FILE" pull
fi

# ============================================
# Deploy
# ============================================
log_info "Starting services..."
if [ "$ENVIRONMENT" = "staging" ]; then
    docker compose --env-file "$ENV_FILE" --profile staging up -d
else
    docker compose --env-file "$ENV_FILE" up -d
fi

# ============================================
# Health Check Wait
# ============================================
log_info "Waiting for services to be healthy..."
sleep 15

# Check critical services
SERVICES=("wp-prod-db" "wp-prod-redis" "wp-prod-php" "wp-prod-nginx")
ALL_HEALTHY=true

for service in "${SERVICES[@]}"; do
    if docker ps --filter "name=$service" --filter "health=healthy" --format "{{.Names}}" | grep -q "$service"; then
        log_info "  $service: healthy"
    elif docker ps --filter "name=$service" --format "{{.Names}}" | grep -q "$service"; then
        log_warn "  $service: running (health check pending)"
    else
        log_warn "  $service: not found"
        ALL_HEALTHY=false
    fi
done

# ============================================
# Post-deploy Setup
# ============================================
log_info "Setting file permissions on WordPress data..."
# Fix permissions on wp-content if needed
docker exec wp-prod-php sh -c 'chown -R www-data:www-data /var/www/html/wp-content 2>/dev/null || true'
docker exec wp-prod-php sh -c 'find /var/www/html/wp-content -type d -exec chmod 755 {} \; 2>/dev/null || true'
docker exec wp-prod-php sh -c 'find /var/www/html/wp-content -type f -exec chmod 644 {} \; 2>/dev/null || true'

# ============================================
# Summary
# ============================================
echo ""
log_info "============================================"
log_info "Deployment Complete!"
log_info "============================================"
echo ""
log_info "Services running:"
docker compose --env-file "$ENV_FILE" ps
echo ""

if [ "$ALL_HEALTHY" = true ]; then
    log_info "All critical services are healthy"
else
    log_warn "Some services may still be starting. Check with: docker compose ps"
fi

echo ""
log_info "Next steps:"
echo "  1. Visit https://$(grep WP_DOMAIN "$ENV_FILE" | cut -d= -f2 | head -1)/wp-admin/install.php"
echo "  2. Complete WordPress installation"
echo "  3. Install Redis Object Cache plugin"
echo "  4. Set up backup cron: bash scripts/setup-backup-cron.sh"
echo "  5. Set up monitoring: bash scripts/setup-monitoring.sh"
echo ""
