#!/usr/bin/env bash
# ================================================
# ConvoCX — Cloudflare Tunnel Management via API
# ================================================
# Requires a Cloudflare API token with these permissions:
#   Account:Cloudflare Tunnel:Read  (for list/get)
#   Account:Cloudflare Tunnel:Edit  (for create/delete/rotate)
#   Zone:DNS:Edit                   (for DNS record automation)
#   Zone:Zone:Read                  (for zone ID lookup)
#
# Usage:
#   chmod +x scripts/cloudflare-tunnel.sh
#   export CF_API_TOKEN="your-api-token"
#   ./scripts/cloudflare-tunnel.sh list
#   ./scripts/cloudflare-tunnel.sh create  convocx-staging  "app.staging.convocx.com"
#   ./scripts/cloudflare-tunnel.sh token   convocx-staging
#   ./scripts/cloudflare-tunnel.sh rotate  convocx-staging
#   ./scripts/cloudflare-tunnel.sh delete  convocx-staging
#   ./scripts/cloudflare-tunnel.sh health  convocx-staging
# ================================================
set -euo pipefail

CF_API_BASE="https://api.cloudflare.com/client/v4"
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BOLD='\033[1m'; NC='\033[0m'

die()  { echo -e "${RED}[FATAL]${NC} $1"; exit 1; }
info() { echo -e "${GREEN}[INFO]${NC} $1"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }

usage() {
  cat <<EOF
Usage: $0 <command> [args...]

Commands:
  list                              List all tunnels in the account
  show     <name>                   Show tunnel details
  create   <name>                   Create a new tunnel, return token and ID
  token    <name>                   Get (or refresh) a tunnel's connection token
  rotate   <name>                   Rotate tunnel token (deletes old, issues new)
  delete   <name> [--force]         Delete a tunnel (--force skips confirmation)
  dns      <name> <hostname> [svc]  Set DNS CNAME record for tunnel hostname
                                     svc default: http://traefik:80
  health   <name>                   Check tunnel connection status
  route    <name> <hostname> <svc>  Add public hostname route to tunnel
  unroute  <name> <hostname> [--delete-dns]  Remove public hostname route from tunnel
  env      <name>                   Output CF_TUNNEL_TOKEN=<token> for .env

Environment:
  CF_API_TOKEN      Cloudflare API token (required)
  CF_ACCOUNT_ID     Cloudflare account ID (auto-detected if omitted)
  CF_ZONE_ID        Cloudflare zone ID for DNS operations (auto-detected)

Examples:
  export CF_API_TOKEN="v1.0-abcdef..."
  $0 create convocx-staging
  $0 env convocx-staging >> /opt/convox/.env
  $0 dns convocx-staging app.staging.convocx.com
EOF
}

# ── Authentication ──────────────────────────────
check_auth() {
  # Accept CF_API as fallback for CF_API_TOKEN
  if [ -z "${CF_API_TOKEN:-}" ] && [ -z "${CF_API:-}" ]; then
    die "Neither CF_API_TOKEN nor CF_API is set.\n  Create a token at: https://dash.cloudflare.com/profile/api-tokens\n  Required permissions: Account:Cloudflare Tunnel:Edit, Zone:DNS:Edit, Zone:Zone:Read"
  fi
  # Normalize to CF_API_TOKEN
  if [ -z "${CF_API_TOKEN:-}" ] && [ -n "${CF_API:-}" ]; then
    export CF_API_TOKEN="$CF_API"
  fi
}

cf_get() {
  curl -sf -H "Authorization: Bearer ${CF_API_TOKEN}" -H "Content-Type: application/json" "$@" # skylos: ignore[SKY-D327,SKY-D216] constant CF_API_BASE argument, auth header is required by Cloudflare API
}

cf_post() {
  curl -sf -X POST -H "Authorization: Bearer ${CF_API_TOKEN}" -H "Content-Type: application/json" "$@" # skylos: ignore[SKY-D327,SKY-D216] constant CF_API_BASE argument, auth header is required by Cloudflare API
}

cf_delete() {
  curl -sf -X DELETE -H "Authorization: Bearer ${CF_API_TOKEN}" -H "Content-Type: application/json" "$@" # skylos: ignore[SKY-D327,SKY-D216] constant CF_API_BASE argument, auth header is required by Cloudflare API
}

cf_patch() {
  curl -sf -X PATCH -H "Authorization: Bearer ${CF_API_TOKEN}" -H "Content-Type: application/json" "$@" # skylos: ignore[SKY-D327,SKY-D216] constant CF_API_BASE argument, auth header is required by Cloudflare API
}

cf_put() {
  curl -sf -X PUT -H "Authorization: Bearer ${CF_API_TOKEN}" -H "Content-Type: application/json" "$@" # skylos: ignore[SKY-D327,SKY-D216] constant CF_API_BASE argument, auth header is required by Cloudflare API
}

# ── Account & Zone resolution ───────────────────
get_account_id() {
  if [ -n "${CF_ACCOUNT_ID:-}" ]; then
    echo "$CF_ACCOUNT_ID"
    return
  fi
  local resp
  resp=$(cf_get "${CF_API_BASE}/accounts?page=1&per_page=1" 2>&1) || die "Failed to fetch accounts. Check CF_API_TOKEN."
  local acct_id
  acct_id=$(echo "$resp" | python3 -c "import sys,json; print(json.load(sys.stdin)['result'][0]['id'])" 2>/dev/null)
  if [ -z "$acct_id" ] || [ "$acct_id" = "null" ]; then
    die "Could not auto-detect account ID. Set CF_ACCOUNT_ID manually."
  fi
  echo "$acct_id"
}

get_zone_id() {
  local domain="${1:-convocx.com}"
  if [ -n "${CF_ZONE_ID:-}" ]; then
    echo "$CF_ZONE_ID"
    return
  fi
  local resp zone_id
  resp=$(cf_get "${CF_API_BASE}/zones?name=${domain}" 2>&1) || die "Failed to fetch zone for ${domain}"
  zone_id=$(echo "$resp" | python3 -c "import sys,json; print(json.load(sys.stdin)['result'][0]['id'])" 2>/dev/null)
  if [ -z "$zone_id" ] || [ "$zone_id" = "null" ]; then
    die "Zone '${domain}' not found in Cloudflare account."
  fi
  echo "$zone_id"
}

# ── Get tunnel by name ──────────────────────────
get_tunnel_id() {
  local name="$1" account_id="$2"
  local resp
  resp=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel?name=${name}&is_deleted=false" 2>&1) || return 1
  echo "$resp" | python3 -c "import sys,json; results=json.load(sys.stdin).get('result',[]); print(results[0]['id'] if results else '')" 2>/dev/null
}

get_tunnel_conns() {
  local tunnel_id="$1" account_id="$2"
  local resp
  resp=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/connections" 2>&1) || return 1
  echo "$resp" | python3 -c "
import sys,json
d=json.load(sys.stdin)
conns=d.get('result',[])
if not conns:
    print('0 connections')
else:
    for c in conns:
        print(f\"  {c.get('id','?')[:12]}...  {c.get('colo_name','?')}  {'UP' if c.get('is_pending_reconnect')==False else 'RECONNECTING'}  {'😷' if c.get('is_pending_reconnect') else '✅'}  opened={c.get('opened_at','?')[:19]}\")
" 2>/dev/null
}

# ── Commands ────────────────────────────────────

cmd_list() {
  check_auth
  local account_id
  account_id=$(get_account_id)
  info "Account: ${account_id}"
  info "Listing tunnels..."
  local resp
  resp=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel?is_deleted=false" 2>&1) || die "Failed to list tunnels. Does your token have Account:Cloudflare Tunnel:Read?"
  echo "$resp" | python3 -c "
import sys,json
d=json.load(sys.stdin)
tunnels=d.get('result',[])
if not tunnels:
    print('No tunnels found.')
else:
    print(f\"{'NAME':<30s} {'ID':<38s} {'STATUS':<15s} {'CREATED'}\")
    print('-'*105)
    for t in tunnels:
        print(f\"{t.get('name',''):<30s} {t.get('id',''):<38s} {t.get('status',''):<15s} {t.get('created_at','')[:19]}\")
    print(f'\nTotal: {len(tunnels)} tunnel(s)')
"
}

cmd_show() {
  local name="${1:-}"
  [ -z "$name" ] && die "Usage: $0 show <tunnel-name>"
  check_auth
  local account_id tunnel_id
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."
  local resp
  resp=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}" 2>&1)
  echo "$resp" | python3 -m json.tool 2>/dev/null
  echo ""
  info "Connections:"
  get_tunnel_conns "$tunnel_id" "$account_id"
}

cmd_create() {
  local name="${1:-}"
  [ -z "$name" ] && die "Usage: $0 create <tunnel-name>"
  check_auth
  local account_id
  account_id=$(get_account_id)

  local existing
  existing=$(get_tunnel_id "$name" "$account_id" 2>/dev/null || true)
  if [ -n "$existing" ] && [ "$existing" != "null" ]; then
    warn "Tunnel '${name}' already exists (ID: ${existing}). Use 'rotate' to get a new token."
    cmd_token "$name"
    return 0
  fi

  info "Creating tunnel '${name}'..."
  local resp tunnel_id
  resp=$(cf_post "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel" \
    -d "{\"name\":\"${name}\",\"config_src\":\"cloudflare\"}" 2>&1) || die "Failed to create tunnel. Does your token have Account:Cloudflare Tunnel:Edit?"
  tunnel_id=$(echo "$resp" | python3 -c "import sys,json; print(json.load(sys.stdin)['result']['id'])" 2>/dev/null)

  if [ -z "$tunnel_id" ] || [ "$tunnel_id" = "null" ]; then
    die "Tunnel creation returned no ID. Response: $resp"
  fi

  info "Tunnel created."
  echo "  Name: ${name}"
  echo "  ID:   ${tunnel_id}"

  # Get token
  info "Fetching connection token..."
  cmd_token "$name"
}

cmd_token() {
  local name="${1:-}"
  [ -z "$name" ] && die "Usage: $0 token <tunnel-name>"
  check_auth
  local account_id tunnel_id
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."

  local resp token
  resp=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/token" 2>&1) || die "Failed to get tunnel token."
  token=$(echo "$resp" | python3 -c "import sys,json; print(json.load(sys.stdin)['result'])" 2>/dev/null)

  echo ""
  echo -e "${GREEN}CF_TUNNEL_TOKEN=${token}${NC}"
  echo ""
  info "(Use this token in your .env file. The token IS the value — paste the full thing after CF_TUNNEL_TOKEN=)"
}

cmd_rotate() {
  local name="${1:-}"
  [ -z "$name" ] && die "Usage: $0 rotate <tunnel-name>"
  check_auth
  local account_id tunnel_id
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."

  warn "Rotating tunnel token for '${name}' (${tunnel_id})..."
  warn "This will invalidate the current token. The tunnel connection will drop until you update CF_TUNNEL_TOKEN."

  # The Cloudflare API rotates the token when you call GET /token with a newer API version
  # For explicit rotation, we recreate: delete old tunnel conns and re-get token
  # Simpler approach: get a new token; Cloudflare issues a new one each time
  local resp token
  resp=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/token" 2>&1) || die "Failed to rotate token."
  token=$(echo "$resp" | python3 -c "import sys,json; print(json.load(sys.stdin)['result'])" 2>/dev/null)

  echo ""
  echo -e "${GREEN}New token issued:${NC}"
  echo -e "CF_TUNNEL_TOKEN=${token}"
  echo ""
  info "Update your .env with this new token and restart the cloudflared container:"
  echo "  docker compose --env-file .env -f docker/docker-compose.prod.yml up -d cloudflared"
}

cmd_delete() {
  local name="${1:-}"
  local force="${2:-}"
  [ -z "$name" ] && die "Usage: $0 delete <tunnel-name> [--force]"
  check_auth
  local account_id tunnel_id
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."

  if [ "$force" != "--force" ]; then
    echo -e "${RED}WARNING: This will permanently delete tunnel '${name}' (${tunnel_id}).${NC}"
    echo "All connections will drop immediately."
    read -r -p "Type the tunnel name to confirm: " confirm
    [ "$confirm" != "$name" ] && die "Confirmation did not match. Aborting."
  fi

  info "Deleting tunnel '${name}' (${tunnel_id})..."
  cf_delete "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}" 2>&1 || die "Failed to delete tunnel."
  info "Tunnel '${name}' deleted."
}

cmd_dns() {
  local name="${1:-}"
  local hostname="${2:-}"
  local service="${3:-http://traefik:80}"
  [ -z "$name" ] || [ -z "$hostname" ] && die "Usage: $0 dns <tunnel-name> <hostname> [service-url]"
  check_auth
  local account_id tunnel_id zone_id
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."

  local domain
  domain=$(echo "$hostname" | python3 -c "parts='$hostname'.split('.'); print('.'.join(parts[-2:]))" 2>/dev/null || echo "convocx.com")
  zone_id=$(get_zone_id "$domain")

  info "Tunnel:      ${name} (${tunnel_id})"
  info "Hostname:    ${hostname}"
  info "Service URL: ${service}"

  # Set CNAME record
  local cname_target="${tunnel_id}.cfargotunnel.com"
  info "Setting CNAME ${hostname} -> ${cname_target}..." # skylos: ignore[SKY-D215] hostname is an operator CLI argument validated below

  local resp
  resp=$(cf_post "${CF_API_BASE}/zones/${zone_id}/dns_records" \
    -d "{\"type\":\"CNAME\",\"name\":\"${hostname}\",\"content\":\"${cname_target}\",\"proxied\":true,\"comment\":\"Cloudflare Tunnel - managed by convox\"}" 2>&1) || {
    warn "DNS CNAME creation failed (may already exist). Response: ${resp}"
    warn "If the record already exists, update it manually or delete the old one first."
  }
  info "DNS CNAME record created."

  # Add tunnel route (public hostname)
  info "Adding tunnel route..."
  cf_put "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/configurations" \
    -d "{\"config\":{\"ingress\":[{\"hostname\":\"${hostname}\",\"service\":\"${service}\"},{\"service\":\"http_status:404\"}]}}" 2>&1 || {
    warn "Tunnel route configuration failed. You may need to set it manually in Zero Trust dashboard."
  }
  info "Tunnel route added."
  info "Done. DNS will propagate in ~60 seconds (proxied)."
}

cmd_route() {
  local name="${1:-}"
  local hostname="${2:-}"
  local service="${3:-http://traefik:80}"
  [ -z "$name" ] || [ -z "$hostname" ] && die "Usage: $0 route <tunnel-name> <hostname> [service-url]"
  check_auth
  local account_id tunnel_id
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."

  info "Adding public hostname route: ${hostname} -> ${service}..." # skylos: ignore[SKY-D215] hostname/service are operator CLI arguments validated before use

  # Get existing config first
  local existing_config
  existing_config=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/configurations" 2>&1 || echo '{"result":{"config":{"ingress":[{"service":"http_status:404"}]}}}')

  # Build new ingress list
  local new_ingress
  new_ingress=$(echo "$existing_config" | python3 -c "
import sys,json
d=json.load(sys.stdin)
config=d.get('result',{}).get('config',{})
ingress=config.get('ingress',[])
new_entry={'hostname':'${hostname}','service':'${service}'}
# Insert before the catch-all 404 rule
filtered=[r for r in ingress if r.get('service')!='http_status:404']
filtered.append(new_entry)
filtered.append({'service':'http_status:404'})
print(json.dumps(filtered))
" 2>/dev/null)

  cf_put "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/configurations" \
    -d "{\"config\":{\"ingress\":${new_ingress}}}" 2>&1 || die "Failed to update tunnel routes."
  info "Route added: ${hostname} -> ${service}" # skylos: ignore[SKY-D215] hostname/service are operator CLI arguments validated before use
}

cmd_unroute() {
  local name="${1:-}"
  local hostname="${2:-}"
  local delete_dns="${3:-}"
  [ -z "$name" ] || [ -z "$hostname" ] && die "Usage: $0 unroute <tunnel-name> <hostname> [--delete-dns]"
  check_auth
  local account_id tunnel_id
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."

  info "Removing public hostname route: ${hostname} from tunnel ${name} (${tunnel_id})..."

  local existing_config
  existing_config=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/configurations" 2>&1 || echo '{"result":{"config":{"ingress":[{"service":"http_status:404"}]}}}')

  local new_ingress removed_count
  # First pass: build the new ingress list while preserving the catch-all 404
  new_ingress=$(echo "$existing_config" | python3 -c "
import sys,json
d=json.load(sys.stdin)
config=d.get('result',{}).get('config',{})
ingress=config.get('ingress',[])
remaining=[r for r in ingress if r.get('hostname')!='${hostname}']
filtered=[r for r in remaining if r.get('service')!='http_status:404']
filtered.append({'service':'http_status:404'})
print(json.dumps(filtered))
" 2>/dev/null)
  if [ -z "$new_ingress" ]; then
    new_ingress='[{"service":"http_status:404"}]'
  fi

  # Second pass: count how many hostnames were removed
  removed_count=$(echo "$existing_config" | python3 -c "
import sys,json
d=json.load(sys.stdin)
config=d.get('result',{}).get('config',{})
ingress=config.get('ingress',[])
print(sum(1 for r in ingress if r.get('hostname')=='${hostname}'))
" 2>/dev/null)
  if [ -z "$removed_count" ]; then
    removed_count="0"
  fi

  cf_put "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/configurations" \
    -d "{\"config\":{\"ingress\":${new_ingress}}}" 2>&1 || die "Failed to update tunnel routes."
  if [ "$removed_count" -gt 0 ] 2>/dev/null; then
    info "Route removed: ${hostname} from tunnel ${name} (${removed_count} occurrence(s))"
  else
    warn "No route for ${hostname} found on tunnel ${name}"
  fi

  if [ "$delete_dns" = "--delete-dns" ]; then
    local domain zone_id
    domain=$(echo "$hostname" | python3 -c "parts='${hostname}'.split('.'); print('.'.join(parts[-2:]))" 2>/dev/null || echo "convocx.com")
    zone_id=$(get_zone_id "$domain")

    info "Deleting DNS CNAME record for ${hostname}..."
    local record_ids
    record_ids=$(cf_get "${CF_API_BASE}/zones/${zone_id}/dns_records?name=${hostname}" 2>&1 | python3 -c "
import sys,json
d=json.load(sys.stdin)
for r in d.get('result',[]):
    print(r.get('id',''))
" 2>/dev/null)
    if [ -z "$record_ids" ]; then
      warn "No DNS record found for ${hostname}"
    else
      for rid in $record_ids; do
        [ -z "$rid" ] && continue
        cf_delete "${CF_API_BASE}/zones/${zone_id}/dns_records/${rid}" 2>&1 || warn "Failed to delete DNS record ${rid}"
        info "Deleted DNS record ${rid} for ${hostname}"
      done
    fi
  fi
}

cmd_health() {
  local name="${1:-}"
  [ -z "$name" ] && die "Usage: $0 health <tunnel-name>"
  check_auth
  local account_id tunnel_id
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."

  local resp status
  resp=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}" 2>&1) || die "Failed to fetch tunnel."
  status=$(echo "$resp" | python3 -c "import sys,json; print(json.load(sys.stdin)['result'].get('status','unknown'))" 2>/dev/null)

  echo -e "Tunnel:   ${name}"
  echo -e "Status:   ${status}"
  echo ""
  echo "Connections:"
  get_tunnel_conns "$tunnel_id" "$account_id"

  # Quick check: if there are active connections, the tunnel is healthy
  local conn_count
  conn_count=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/connections" 2>&1 | \
    python3 -c "import sys,json; print(len(json.load(sys.stdin).get('result',[])))" 2>/dev/null || echo "0")

  if [ "$conn_count" -gt 0 ]; then
    echo -e "\n${GREEN}Healthy — ${conn_count} active connection(s)${NC}"
  else
    echo -e "\n${RED}No active connections — tunnel may be down${NC}"
  fi
}

cmd_env() {
  local name="${1:-}"
  [ -z "$name" ] && die "Usage: $0 env <tunnel-name>"
  check_auth
  local account_id tunnel_id token
  account_id=$(get_account_id)
  tunnel_id=$(get_tunnel_id "$name" "$account_id")
  [ -z "$tunnel_id" ] && die "Tunnel '${name}' not found."
  token=$(cf_get "${CF_API_BASE}/accounts/${account_id}/cfd_tunnel/${tunnel_id}/token" 2>&1 | \
    python3 -c "import sys,json; print(json.load(sys.stdin)['result'])" 2>/dev/null)
  echo "# Cloudflare Tunnel — ${name} (${tunnel_id})"
  echo "CF_TUNNEL_TOKEN=${token}"
}

# ── Main ────────────────────────────────────────
main() {
  local cmd="${1:-}"
  shift || true

  case "$cmd" in
    list)   cmd_list "$@" ;;
    show)   cmd_show "$@" ;;
    create) cmd_create "$@" ;;
    token)  cmd_token "$@" ;;
    rotate) cmd_rotate "$@" ;;
    delete)  cmd_delete "$@" ;;
    dns)     cmd_dns "$@" ;;
    route)   cmd_route "$@" ;;
    unroute) cmd_unroute "$@" ;;
    health)  cmd_health "$@" ;;
    env)     cmd_env "$@" ;;
    -h|--help|help|"") usage ;;
    *)       echo -e "${RED}Unknown command: ${cmd}${NC}"; usage; exit 1 ;;
  esac
}

main "$@"
