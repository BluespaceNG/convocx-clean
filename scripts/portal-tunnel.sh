#!/usr/bin/env bash
# ================================================
# ConvoCX — Portal API Cloudflare Tunnel Setup
# ================================================
# Exposes the Portal API via a Cloudflare Tunnel so it can
# receive webhooks from external channels (Facebook, Twitter, etc).
#
# This script:
#   1. Creates a dedicated Portal tunnel (or uses an existing one)
#   2. Sets up DNS for portal.convocx.com
#   3. Routes traffic to the Portal service (port 3000)
#   4. Outputs the tunnel token for docker .env
#
# Prerequisites:
#   export CF_API_TOKEN="your-cloudflare-api-token"
#   (needs: Account:Cloudflare Tunnel:Edit, Zone:DNS:Edit, Zone:Zone:Read)
#
# Usage:
#   chmod +x scripts/portal-tunnel.sh
#   export CF_API_TOKEN="v1.0-..."
#   ./scripts/portal-tunnel.sh           # Full auto-setup
#   ./scripts/portal-tunnel.sh token     # Just get the token
#   ./scripts/portal-tunnel.sh status    # Check tunnel health
# ================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TUNNEL_SH="${SCRIPT_DIR}/cloudflare-tunnel.sh"

TUNNEL_NAME="${CONVOX_PORTAL_TUNNEL:-convocx-portal}"
PORTAL_HOSTNAME="${CONVOX_PORTAL_HOSTNAME:-portal.convocx.com}"
PORTAL_SERVICE="${CONVOX_PORTAL_SERVICE:-http://portal:3000}"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BOLD='\033[1m'; NC='\033[0m'

die()  { echo -e "${RED}[FATAL]${NC} $1"; exit 1; }
info() { echo -e "${GREEN}[INFO]${NC} $1"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }

check_prereqs() {
  if [ ! -f "$TUNNEL_SH" ]; then
    die "cloudflare-tunnel.sh not found at $TUNNEL_SH"
  fi
  if [ -z "${CF_API_TOKEN:-}" ] && [ -z "${CF_API:-}" ]; then
    die "Neither CF_API_TOKEN nor CF_API is set.\n  Export your Cloudflare API token:\n  export CF_API_TOKEN=\"v1.0-...\"\n  Token needs: Account:Cloudflare Tunnel:Edit, Zone:DNS:Edit, Zone:Zone:Read"
  fi
}

# ── Full setup: create tunnel, DNS, route, output token ──
cmd_setup() {
  check_prereqs

  echo ""
  echo -e "${BOLD}=== ConvoCX Portal API Cloudflare Tunnel Setup ===${NC}"
  echo ""
  echo "  Tunnel:   ${TUNNEL_NAME}"
  echo "  Hostname: ${PORTAL_HOSTNAME}"
  echo "  Service:  ${PORTAL_SERVICE}"
  echo ""

  # Step 1: Create tunnel (or get existing)
  info "Step 1/4: Creating tunnel '${TUNNEL_NAME}'..."
  bash "$TUNNEL_SH" create "$TUNNEL_NAME" 2>&1 || {
    warn "Tunnel creation may have failed or tunnel already exists. Continuing..."
  }

  # Step 2: Set DNS CNAME + tunnel route
  info "Step 2/4: Setting DNS + tunnel route for ${PORTAL_HOSTNAME}..."
  bash "$TUNNEL_SH" dns "$TUNNEL_NAME" "$PORTAL_HOSTNAME" "$PORTAL_SERVICE" 2>&1 || {
    warn "DNS/route setup had issues. You may need to configure manually in Cloudflare Zero Trust dashboard."
  }

  # Step 3: Output token for .env
  info "Step 3/4: Fetching tunnel token..."
  echo ""
  bash "$TUNNEL_SH" env "$TUNNEL_NAME" 2>&1 || {
    warn "Failed to get tunnel token."
  }

  # Step 4: Health check
  info "Step 4/4: Tunnel health check..."
  bash "$TUNNEL_SH" health "$TUNNEL_NAME" 2>&1 || {
    warn "Health check failed. Tunnel may not be connected yet."
  }

  echo ""
  echo -e "${BOLD}=== Setup Complete ===${NC}"
  echo ""
  echo "Next steps:"
  echo "  1. Copy the CF_TUNNEL_TOKEN_PORTAL above to your docker .env file"
  echo "  2. Ensure the cloudflared-portal container is in docker-compose.prod.yml"
  echo "  3. Deploy: docker compose --env-file docker/.env.production -f docker/docker-compose.prod.yml up -d"
  echo "  4. Verify: curl -I https://${PORTAL_HOSTNAME}/api/v1/accounts/1/inboxes"
  echo "  5. Portal webhook URL: https://${PORTAL_HOSTNAME}/api/v1/accounts/{account_id}/webhooks"
  echo ""
}

# ── Token-only ──
cmd_token() {
  check_prereqs
  bash "$TUNNEL_SH" env "$TUNNEL_NAME"
}

# ── Status check ──
cmd_status() {
  check_prereqs
  bash "$TUNNEL_SH" show "$TUNNEL_NAME"
  echo ""
  bash "$TUNNEL_SH" health "$TUNNEL_NAME"
}

# ── DNS only ──
cmd_dns() {
  check_prereqs
  bash "$TUNNEL_SH" dns "$TUNNEL_NAME" "$PORTAL_HOSTNAME" "$PORTAL_SERVICE"
}

# ── Rotate token ──
cmd_rotate() {
  check_prereqs
  warn "Rotating Portal tunnel token. The current tunnel will disconnect until you update CF_TUNNEL_TOKEN_PORTAL."
  bash "$TUNNEL_SH" rotate "$TUNNEL_NAME"
}

# ── Delete tunnel ──
cmd_delete() {
  check_prereqs
  warn "This will permanently delete the Portal tunnel '${TUNNEL_NAME}'."
  warn "All webhook traffic to Portal will stop."
  read -r -p "Type '${TUNNEL_NAME}' to confirm: " confirm
  if [ "$confirm" != "$TUNNEL_NAME" ]; then
    die "Confirmation failed. Aborting."
  fi
  bash "$TUNNEL_SH" delete "$TUNNEL_NAME" --force
}

# ── Usage ──
usage() {
  cat <<EOF
Usage: $0 [command]

Commands:
  (none)     Full setup: create tunnel, DNS, route, token
  token      Output CF_TUNNEL_TOKEN for .env
  status     Show tunnel details and health
  dns        Set DNS + tunnel route only
  rotate     Rotate tunnel token (old token stops working)
  delete     Delete the Portal tunnel

Environment:
  CF_API_TOKEN               Cloudflare API token (required)
  CONVOX_PORTAL_TUNNEL     Tunnel name (default: ${TUNNEL_NAME})
  CONVOX_PORTAL_HOSTNAME   Public hostname (default: ${PORTAL_HOSTNAME})
  CONVOX_PORTAL_SERVICE    Internal service URL (default: ${PORTAL_SERVICE})

Examples:
  export CF_API_TOKEN="v1.0-..."
  $0                    # Full auto-setup
  $0 token              # Just get the token
  $0 status             # Check tunnel health
EOF
}

# ── Main ──
main() {
  local cmd="${1:-setup}"
  case "$cmd" in
    setup|"")  cmd_setup ;;
    token)     cmd_token ;;
    status)    cmd_status ;;
    dns)       cmd_dns ;;
    rotate)    cmd_rotate ;;
    delete)    cmd_delete ;;
    -h|--help|help) usage ;;
    *)         echo -e "${RED}Unknown command: ${cmd}${NC}"; usage; exit 1 ;;
  esac
}

main "$@"
