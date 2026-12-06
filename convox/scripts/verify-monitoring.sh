#!/usr/bin/env bash
# ConvoCX - Monitoring stack verification script
# Validates: Prometheus, Alertmanager, Grafana, exporters, alert rules, dashboards
set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

COMPOSE_FILE="$(dirname "$0")/../docker/docker-compose.prod.yml"
PASS=0
FAIL=0
WARN=0

pass() { echo -e "  ${GREEN}[PASS]${NC} $1"; PASS=$((PASS + 1)); }
fail() { echo -e "  ${RED}[FAIL]${NC} $1"; FAIL=$((FAIL + 1)); }
warn() { echo -e "  ${YELLOW}[WARN]${NC} $1"; WARN=$((WARN + 1)); }

check_http() {
  local url="$1" label="$2" expected="${3:-200}"
  local status
  status=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$url" 2>/dev/null || echo "000")
  if [ "$status" = "$expected" ]; then
    pass "$label"
  else
    fail "$label (HTTP $status, expected $expected)"
  fi
}

check_container_running() {
  local container="$1"
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$container"; then
    pass "$container is running"
  else
    fail "$container is NOT running"
  fi
}

check_prometheus_target() {
  local job="$1" expected="${2:-1}"
  local up
  up=$(curl -s --max-time 5 "http://localhost:9090/api/v1/query?query=up{job=\"$job\"}" 2>/dev/null | \
       python3 -c "import json,sys; d=json.load(sys.stdin); print(d['data']['result'][0]['value'][1])" 2>/dev/null || echo "0")
  if [ "$up" = "$expected" ]; then
    pass "Scrape target $job is UP"
  else
    fail "Scrape target $job is DOWN (up=$up, expected=$expected)"
  fi
}

echo "========================================"
echo "  ConvoCX Monitoring Verification"
echo "========================================"
echo ""

echo "--- Container Status ---"
for c in convox-prometheus convox-alertmanager convox-grafana \
         convox-postgres-exporter convox-redis-exporter convox-backup-exporter; do
  check_container_running "$c"
done
echo ""

echo "--- Endpoint Health ---"
check_http "http://localhost:9090/-/healthy" "Prometheus healthy"
check_http "http://localhost:9093/-/healthy" "Alertmanager healthy"
check_http "http://localhost:3000/api/health" "Grafana healthy"
check_http "http://localhost:9187/metrics" "Postgres exporter metrics" "200"
check_http "http://localhost:9121/metrics" "Redis exporter metrics" "200"
check_http "http://localhost:9188/health" "Backup exporter health" "200"
echo ""

echo "--- Prometheus Scrape Targets ---"
check_prometheus_target "convox-backend" "1"
check_prometheus_target "convox-postgres" "1"
check_prometheus_target "convox-redis" "1"
check_prometheus_target "convox-traefik" "1"
check_prometheus_target "prometheus" "1"
check_prometheus_target "convox-backup" "1"
echo ""

echo "--- Prometheus Alert Rules ---"
alert_count=$(curl -s --max-time 5 "http://localhost:9090/api/v1/rules?type=alert" 2>/dev/null | \
              python3 -c "import json,sys; d=json.load(sys.stdin); rules=d['data']['groups']; print(sum(len(g['rules']) for g in rules))" 2>/dev/null || echo "0")
if [ "$alert_count" -ge 6 ]; then
  pass "$alert_count alert rules loaded (expected >= 6)"
else
  fail "Only $alert_count alert rules loaded (expected >= 6)"
fi
echo ""

echo "--- Alertmanager Status ---"
am_healthy=$(curl -s --max-time 5 "http://localhost:9093/api/v2/status" 2>/dev/null | \
             python3 -c "import json,sys; d=json.load(sys.stdin); print(d.get('cluster',{}).get('status','unknown'))" 2>/dev/null || echo "error")
echo "  Alertmanager cluster status: $am_healthy"
echo ""

echo "--- Grafana Dashboards ---"
grafana_auth="admin:${GRAFANA_ADMIN_PASSWORD:-admin}"
dashboards=$(curl -s -u "$grafana_auth" --max-time 5 \
  "http://localhost:3000/api/search?query=ConvoCX" 2>/dev/null | \
  python3 -c "import json,sys; d=json.load(sys.stdin); print(len(d))" 2>/dev/null || echo "0")
if [ "$dashboards" -ge 1 ]; then
  pass "$dashboards ConvoCX dashboard(s) found"
else
  fail "No ConvoCX dashboards found"
fi
echo ""

echo "========================================"
echo "  Results: ${GREEN}$PASS passed${NC}, ${RED}$FAIL failed${NC}, ${YELLOW}$WARN warnings${NC}"
echo "========================================"

if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
