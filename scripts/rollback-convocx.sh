#!/bin/bash
# ============================================
# ConvoCX — Rollback Script
# ============================================
# Rolls back to a previous deployment SHA.
# Pulls the SHA-tagged image from GHCR, retags
# it as the active tag, and redeploys.
#
# Usage:
#   bash rollback-convocx.sh [staging|production] [sha]
#
#   If sha is omitted, rolls back to the previous
#   deployment (reads /opt/convox/.deploy-previous).
#
#   If sha is "list", prints deployment history.
# ============================================

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info()  { echo -e "${GREEN}[INFO]${NC}  $1"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC}  $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

ENV="${1:-production}"
TARGET_SHA="${2:-}"

if [ "$ENV" != "staging" ] && [ "$ENV" != "production" ]; then
    log_error "Usage: bash rollback-convocx.sh [staging|production] [sha]"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_ROOT="$(dirname "$SCRIPT_DIR")"
COMPOSE_DIR="${APP_ROOT}/docker"
ENV_FILE="${COMPOSE_DIR}/.env.${ENV}"
DEPLOY_TRACK_DIR="/opt/convox"
CURRENT_FILE="${DEPLOY_TRACK_DIR}/.deploy-current"
PREVIOUS_FILE="${DEPLOY_TRACK_DIR}/.deploy-previous"
REGISTRY="ghcr.io"
IMAGE_BASE="ghcr.io/bluespaceng/convocx-clean/convox"

normalize_sha() {
    local sha="$1"
    echo "${sha:0:7}"
}

# ── Validate environment ──
if [ ! -f "$ENV_FILE" ]; then
    log_error "Environment file not found: $ENV_FILE"
fi

if ! command -v docker &>/dev/null; then
    log_error "Docker is not installed."
fi

# ── Ensure we are on the target host ──
if [ ! -d "$DEPLOY_TRACK_DIR" ]; then
    log_error "Deploy directory not found: $DEPLOY_TRACK_DIR. Are you on the target CT?"
fi

cd "$DEPLOY_TRACK_DIR"

# ── History mode ──
if [ "$TARGET_SHA" = "list" ]; then
    echo ""
    log_info "Deployment History (${ENV}):"
    if [ -f "$CURRENT_FILE" ]; then
        echo "  current:  $(cat "$CURRENT_FILE")"
    else
        echo "  current:  (none)"
    fi
    if [ -f "$PREVIOUS_FILE" ]; then
        echo "  previous: $(cat "$PREVIOUS_FILE")"
    else
        echo "  previous: (none)"
    fi

    COMPOSE_ARGS=()
    if [ "$ENV" = "staging" ]; then
        COMPOSE_ARGS=(-f "${COMPOSE_DIR}/docker-compose.prod.yml" -f "${COMPOSE_DIR}/docker-compose.staging.yml")
    else
        COMPOSE_ARGS=(-f "${COMPOSE_DIR}/docker-compose.prod.yml")
    fi

    echo ""
    echo "  Running images:"
    docker compose --env-file "$ENV_FILE" "${COMPOSE_ARGS[@]}" images backend frontend 2>/dev/null | tail -n +2 | awk '{print "    backend:  " $3 "\n    frontend: " $4}'
    echo ""
    exit 0
fi

# ── Resolve target SHA ──
if [ -z "$TARGET_SHA" ]; then
    if [ ! -f "$PREVIOUS_FILE" ]; then
        log_error "No previous deployment SHA found. Provide an explicit SHA or deploy at least twice."
    fi
    TARGET_SHA=$(cat "$PREVIOUS_FILE")
    log_info "Rolling back to previous deployment: ${TARGET_SHA}"
else
    log_info "Rolling back to specified SHA: ${TARGET_SHA}"
fi

TARGET_SHA=$(normalize_sha "$TARGET_SHA")

# ── Record current SHA for pre-rollback auditing ──
CURRENT_SHA=""
if [ -f "$CURRENT_FILE" ]; then
    CURRENT_SHA=$(cat "$CURRENT_FILE")
    log_info "Currently deployed SHA: ${CURRENT_SHA}"
fi

# ── Confirm ──
echo ""
log_warn "============================================"
log_warn "  ROLLBACK CONFIRMATION"
log_warn "============================================"
log_warn "  Environment: ${ENV}"
log_warn "  Rollback to: ${TARGET_SHA}"
if [ -n "$CURRENT_SHA" ]; then
    log_warn "  From:        ${CURRENT_SHA}"
fi
log_warn "============================================"
echo ""
log_warn "This will redeploy backend and frontend with the specified image."
log_warn "Database migrations are NOT reversed. If the rollback target"
log_warn "requires a different schema, restore from backup separately."
echo ""

if [ -z "${CI:-}" ]; then
    read -rp "Type 'rollback' to confirm: " CONFIRM
    if [ "$CONFIRM" != "rollback" ]; then
        log_error "Rollback cancelled."
    fi
fi

# ── Login to GHCR ──
log_info "Logging in to GHCR..."
if [ -n "${GHCR_TOKEN:-}" ]; then
    echo "$GHCR_TOKEN" | docker login "$REGISTRY" -u "${GHCR_USER:-}" --password-stdin
elif [ -n "${GITHUB_TOKEN:-}" ]; then
    echo "$GITHUB_TOKEN" | docker login "$REGISTRY" -u "${GITHUB_ACTOR:-convox}" --password-stdin
else
    log_error "Set GHCR_TOKEN or GITHUB_TOKEN to authenticate with GHCR."
fi

# ── Resolve compose arguments ──
COMPOSE_ARGS=()
if [ "$ENV" = "staging" ]; then
    COMPOSE_ARGS=(-f "${COMPOSE_DIR}/docker-compose.prod.yml" -f "${COMPOSE_DIR}/docker-compose.staging.yml")
else
    COMPOSE_ARGS=(-f "${COMPOSE_DIR}/docker-compose.prod.yml")
fi

# ── Pull SHA-tagged images ──
BACKEND_TAG="sha-${TARGET_SHA}-backend"
FRONTEND_TAG="sha-${TARGET_SHA}-frontend"

log_info "Pulling sha-tagged images..."
docker pull "${IMAGE_BASE}:${BACKEND_TAG}" || log_error "Failed to pull ${BACKEND_TAG}. Has the image been pruned from GHCR?"
docker pull "${IMAGE_BASE}:${FRONTEND_TAG}" || log_error "Failed to pull ${FRONTEND_TAG}. Has the image been pruned from GHCR?"

# ── Retag as active tags ──
log_info "Retagging images for redeploy..."
docker tag "${IMAGE_BASE}:${BACKEND_TAG}" "${IMAGE_BASE}:main-backend"
docker tag "${IMAGE_BASE}:${FRONTEND_TAG}" "${IMAGE_BASE}:main-frontend"

# ── Redeploy with retagged images (skip pull to keep our retags) ──
log_info "Redeploying ${ENV} with rolled-back images..."
docker compose --env-file "$ENV_FILE" "${COMPOSE_ARGS[@]}" up -d --pull never backend frontend

log_info "Waiting for services to stabilize..."
sleep 10

# ── Health checks ──
log_info "Running health checks..."

BACKEND_HEALTHY=false
if docker compose --env-file "$ENV_FILE" "${COMPOSE_ARGS[@]}" exec -T backend node -e "const http=require('http');http.get('http://localhost:3001/api/health/live',r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{console.log(d);process.exit(r.statusCode===200?0:1)})})" 2>/dev/null; then
    BACKEND_HEALTHY=true
    log_info "Backend health check: PASSED"
else
    log_warn "Backend health check: FAILED"
fi

FRONTEND_HEALTHY=false
if [ "$ENV" = "production" ]; then
    if docker compose --env-file "$ENV_FILE" "${COMPOSE_ARGS[@]}" exec -T frontend wget -qO- http://localhost:80 2>/dev/null; then
        FRONTEND_HEALTHY=true
        log_info "Frontend health check: PASSED"
    else
        log_warn "Frontend health check: FAILED"
    fi
else
    if curl -sf -o /dev/null --max-time 10 http://localhost:80 2>/dev/null; then
        FRONTEND_HEALTHY=true
        log_info "Frontend health check: PASSED"
    else
        log_warn "Frontend health check: FAILED"
    fi
fi

# ── Update deploy tracking ──
log_info "Updating deploy tracking files..."
if [ -n "$CURRENT_SHA" ]; then
    echo "$CURRENT_SHA" > "$PREVIOUS_FILE"
fi
echo "$TARGET_SHA" > "$CURRENT_FILE"

# ── Summary ──
echo ""
log_info "============================================"
log_info "  Rollback Complete"
log_info "============================================"
log_info "  Environment: ${ENV}"
log_info "  Deployed SHA: ${TARGET_SHA}"
log_info "  Previous SHA: ${CURRENT_SHA:-none}"
echo ""

if [ "$BACKEND_HEALTHY" = true ] && [ "$FRONTEND_HEALTHY" = true ]; then
    log_info "All health checks passed."
else
    log_warn "Some health checks failed. Check logs:"
    log_warn "  docker compose --env-file ${ENV_FILE} ${COMPOSE_ARGS[*]} logs --tail=50 backend frontend"
fi

docker logout "$REGISTRY" 2>/dev/null || true

if [ "$BACKEND_HEALTHY" = true ] && [ "$FRONTEND_HEALTHY" = true ]; then
    exit 0
else
    exit 1
fi
