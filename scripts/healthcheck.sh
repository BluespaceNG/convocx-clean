#!/usr/bin/env bash
# ConvoCX - Health check script for all services
set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

FAIL=0

check() {
  local name="$1"
  local url="$2"
  local status
  status=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$url" 2>/dev/null || echo "000")
  if [ "$status" = "200" ] || [ "$status" = "401" ]; then
    echo -e "  ${GREEN}[OK]${NC}    $name ($status)"
  else
    echo -e "  ${RED}[FAIL]${NC}  $name (HTTP $status)"
    FAIL=1
  fi
}

check_tcp() {
  local name="$1"
  local host="$2"
  local port="$3"
  if timeout 5 bash -c "echo > /dev/tcp/$host/$port" 2>/dev/null; then
    echo -e "  ${GREEN}[OK]${NC}    $name ($host:$port)"
  else
    echo -e "  ${RED}[FAIL]${NC}  $name ($host:$port unreachable)"
    FAIL=1
  fi
}

echo "=== ConvoCX Health Check ==="
echo ""

echo "Backend API:"
check "API Health" "http://localhost:3001/api/health/live"
check "API Ready" "http://localhost:3001/api/health/ready"
echo ""

echo "Database:"
check_tcp "PostgreSQL" "localhost" "5432"
echo ""

echo "Cache:"
check_tcp "Redis" "localhost" "6379"
echo ""

echo "Monitoring:"
check "Prometheus" "http://localhost:9090/-/healthy"
check "Alertmanager" "http://localhost:9093/-/healthy"
check "Grafana" "http://localhost:3000/api/health"
echo ""

echo "Exporters:"
check "Postgres Exporter" "http://localhost:9187/metrics"
check "Redis Exporter" "http://localhost:9121/metrics"
check "Backup Exporter" "http://localhost:9188/health"
echo ""

DOCKER_COMPOSE_BASE="docker compose --env-file \"${0%/*}/../docker/.env.production\" -f \"${0%/*}/../docker/docker-compose.prod.yml\""

if eval "$DOCKER_COMPOSE_BASE ps traefik 2>/dev/null" | grep -q Up; then
  echo "Production services:"
  check "Traefik" "http://localhost:8080/ping"
  echo ""
fi

if eval "$DOCKER_COMPOSE_BASE ps portal 2>/dev/null" | grep -q "Up"; then
  echo "Portal:"

  for svc in cloudflared-portal portal-postgres portal-redis portal portal-worker; do
    status=$(eval "$DOCKER_COMPOSE_BASE ps --format '{{.Status}}' $svc 2>/dev/null" || echo "not found")
    if echo "$status" | grep -q "healthy"; then
      echo -e "  ${GREEN}[OK]${NC}    $svc (healthy)"
    elif echo "$status" | grep -q "Up"; then
      echo -e "  ${YELLOW}[WARN]${NC}  $svc (running)"
    else
      echo -e "  ${RED}[FAIL]${NC}  $svc ($status)"
      FAIL=1
    fi
  done

  check "Portal Web" "https://portal.convocx.com"
  echo ""
fi

echo "Backups:"
BACKUP_HEALTH="${0%/*}/backup-healthcheck.sh"
if [ -x "$BACKUP_HEALTH" ]; then
  if "$BACKUP_HEALTH" 26 2>/dev/null; then
    echo -e "  ${GREEN}[OK]${NC}    Backups (fresh)"
  else
    echo -e "  ${RED}[FAIL]${NC}  Backups (stale or missing)"
    FAIL=1
  fi
else
  echo -e "  ${YELLOW}[SKIP]${NC}  Backup healthcheck not found"
fi
echo ""

echo ""
if [ "$FAIL" -eq 0 ]; then
  echo -e "${GREEN}All health checks passed.${NC}"
else
  echo -e "${RED}Some health checks failed.${NC}"
fi

exit $FAIL
