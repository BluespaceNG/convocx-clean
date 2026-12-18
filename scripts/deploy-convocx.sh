#!/bin/bash
# ============================================
# ConvoCX — Deployment Script
# ============================================
# Run on the target CT to pull images and deploy.
# Reads .env from /opt/convox/docker/.env.${ENV}
#
# Usage: bash deploy-convocx.sh [staging|production]
# ============================================

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info()  { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

ENV="${1:-production}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_ROOT="$(dirname "$SCRIPT_DIR")"

if [ "$ENV" != "staging" ] && [ "$ENV" != "production" ]; then
    log_error "Usage: bash deploy-convocx.sh [staging|production]"
fi

ENV_FILE="${APP_ROOT}/docker/.env.${ENV}"
if [ ! -f "$ENV_FILE" ]; then
    log_error "Environment file not found: $ENV_FILE"
    log_info "Copy docker/.env.${ENV}.example to docker/.env.${ENV} and fill in values"
    exit 1
fi

IMAGE_BASE="ghcr.io/bluespaceng/convocx-clean/convox"

if ! command -v docker &>/dev/null; then
    log_error "Docker is not installed. Run scripts/setup-ct.sh first."
    exit 1
fi

if docker compose version &>/dev/null; then
    DOCKER_COMPOSE="docker compose"
elif command -v docker-compose &>/dev/null && docker-compose version &>/dev/null; then
    DOCKER_COMPOSE="docker-compose"
else
    log_error "Docker Compose is not installed. Run scripts/setup-ct.sh first."
    exit 1
fi

if grep -q "<generate-" "$ENV_FILE" 2>/dev/null; then
    log_error "Environment file contains placeholder values. Update $ENV_FILE before deploying."
    exit 1
fi

log_info "Deploying ConvoCX to ${ENV}..."
COMPOSE_DIR="${APP_ROOT}/docker"

# ── Authenticate to GHCR if credentials are available ──
if [ -n "${GHCR_PAT:-}" ]; then
  log_info "Authenticating to GHCR..."
  echo "$GHCR_PAT" | docker login ghcr.io -u "${GHCR_USER:-convox-deploy}" --password-stdin 2>/dev/null || log_warn "GHCR login failed (may already be authenticated)"
fi

# ── Pull latest images ──
log_info "Pulling Docker images..."
cd "$COMPOSE_DIR"

if [ "$ENV" = "staging" ]; then
    timeout 300 $DOCKER_COMPOSE --env-file "$ENV_FILE" \
        -f docker-compose.prod.yml \
        -f docker-compose.staging.yml \
        pull backend frontend traefik 2>&1 || log_error "Pull failed — aborting deploy so $ENV cannot run stale images"
else
    timeout 300 $DOCKER_COMPOSE --env-file "$ENV_FILE" \
        -f docker-compose.prod.yml \
        pull backend frontend 2>&1 || log_error "Pull failed — aborting deploy so $ENV cannot run stale images"
fi

# ── Deploy ──
log_info "Starting services..."
if [ "$ENV" = "staging" ]; then
    $DOCKER_COMPOSE --env-file "$ENV_FILE" \
        -f docker-compose.prod.yml \
        -f docker-compose.staging.yml \
        up -d --remove-orphans
else
    $DOCKER_COMPOSE --env-file "$ENV_FILE" \
        -f docker-compose.prod.yml \
        up -d --remove-orphans
fi

# ── Deploy host-level scripts (backup, restore, healthcheck) ──
log_info "Deploying host-level scripts..."
DEPLOY_TRACK_DIR="/opt/convox"
mkdir -p "${DEPLOY_TRACK_DIR}/scripts"
cp -an "${APP_ROOT}/scripts/backup.sh" "${DEPLOY_TRACK_DIR}/scripts/" 2>/dev/null || true
cp -an "${APP_ROOT}/scripts/restore-convocx.sh" "${DEPLOY_TRACK_DIR}/scripts/" 2>/dev/null || true
cp -an "${APP_ROOT}/scripts/backup-healthcheck.sh" "${DEPLOY_TRACK_DIR}/scripts/" 2>/dev/null || true
cp -an "${APP_ROOT}/scripts/backup-monitor.sh" "${DEPLOY_TRACK_DIR}/scripts/" 2>/dev/null || true
cp -an "${APP_ROOT}/scripts/healthcheck.sh" "${DEPLOY_TRACK_DIR}/scripts/" 2>/dev/null || true
cp -an "${APP_ROOT}/scripts/backup-prometheus-exporter.cjs" "${DEPLOY_TRACK_DIR}/scripts/" 2>/dev/null || true
cp -an "${APP_ROOT}/scripts/setup-convocx-backup-cron.sh" "${DEPLOY_TRACK_DIR}/scripts/" 2>/dev/null || true
chmod +x "${DEPLOY_TRACK_DIR}/scripts/"*.sh 2>/dev/null || true
log_info "Host-level scripts deployed to ${DEPLOY_TRACK_DIR}/scripts/"

# ── Health Check Wait ──
log_info "Waiting for services to become healthy..."
sleep 15

# ── Verify ──
log_info "Container status:"
if [ "$ENV" = "staging" ]; then
    $DOCKER_COMPOSE --env-file "$ENV_FILE" \
        -f docker-compose.prod.yml \
        -f docker-compose.staging.yml \
        ps
else
    $DOCKER_COMPOSE --env-file "$ENV_FILE" \
        -f docker-compose.prod.yml \
        ps
fi

echo ""

# Check backend health
if curl -sf -o /dev/null --max-time 10 http://localhost:3001/api/health; then
    log_info "Backend health check: PASSED"
else
    log_warn "Backend health check: FAILED (may still be starting)"
fi

# Check frontend
if curl -sf -o /dev/null --max-time 10 http://localhost:80; then
    log_info "Frontend check: PASSED"
else
    log_warn "Frontend check: FAILED (may still be starting)"
fi

# ── Record deployment SHA for rollback tracking ──
# Branch-scoped tags (CON-494): staging tracks develop-*, production tracks main-*.
DEPLOY_TRACK_DIR="/opt/convox"
mkdir -p "$DEPLOY_TRACK_DIR"

TAG_PREFIX="main"
if [ "$ENV" = "staging" ]; then
    TAG_PREFIX="develop"
fi

DEPLOYED_SHA=$(docker inspect "${IMAGE_BASE}:${TAG_PREFIX}-backend" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' 2>/dev/null | cut -c1-7 || true)
if [ -n "$DEPLOYED_SHA" ]; then
    if [ -f "${DEPLOY_TRACK_DIR}/.deploy-current" ]; then
        cp "${DEPLOY_TRACK_DIR}/.deploy-current" "${DEPLOY_TRACK_DIR}/.deploy-previous" 2>/dev/null || \
            log_warn "Could not update .deploy-previous (permissions) — continuing"
    fi
    echo "$DEPLOYED_SHA" > "${DEPLOY_TRACK_DIR}/.deploy-current" 2>/dev/null || \
        log_warn "Could not write .deploy-current (permissions) — continuing"
    log_info "Deploy SHA recorded: ${DEPLOYED_SHA} (previous: $(cat "${DEPLOY_TRACK_DIR}/.deploy-previous" 2>/dev/null || echo none))"
else
    log_warn "Could not determine deployed SHA from image labels. Rollback tracking skipped."
fi

# ── Prune old images ──
log_info "Pruning old Docker images..."
UNTIL_FILTER="24h"
if [ "$ENV" = "production" ]; then
    UNTIL_FILTER="48h"
fi
docker image prune -a -f --filter "until=${UNTIL_FILTER}"

echo ""
log_info "============================================"
log_info "Deployment to ${ENV} complete."
log_info "============================================"
echo ""
echo "Useful commands (run from docker/ directory):"
echo "  docker compose -f docker/docker-compose.prod.yml logs -f --tail=50 [service]"
echo "  docker compose -f docker/docker-compose.prod.yml restart [service]"
echo ""
echo "Rollback:"
echo "  bash scripts/rollback-convocx.sh ${ENV}"
echo ""

