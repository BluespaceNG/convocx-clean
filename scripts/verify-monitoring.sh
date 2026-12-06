#!/usr/bin/env bash
# ConvoCX — Monitoring stack end-to-end verification
# Runs checks from within the Docker network via docker exec.
# Services are assumed to be on the same compose network (convox-prod / docker_convox-prod).
set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

PASS=0
FAIL=0

pass() { echo -e "  ${GREEN}[PASS]${NC} $1"; PASS=$((PASS + 1)); }
fail() { echo -e "  ${RED}[FAIL]${NC} $1 — $2"; FAIL=$((FAIL + 1)); }
warn() { echo -e "  ${YELLOW}[WARN]${NC} $1 — $2"; }

PROBE_CTR="${PROBE_CTR:-convox-prometheus}"

echo "=== ConvoCX Monitoring Verification ==="
echo ""

# ── 1. Service health ──

echo "1. Service health checks:"

for svc in prometheus alertmanager grafana postgres-exporter redis-exporter backup-exporter; do
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -q "convox-$svc"; then
    pass "$svc container running"
  else
    fail "$svc container" "not running"
  fi
done
echo ""

# ── 2. HTTP endpoints (via docker exec to reach internal docker network) ──

echo "2. HTTP endpoint checks:"

check_internal() {
  local label="$1" url="$2" match_re="${3:-OK|ok|healthy|Healthy|database}"
  local result tmpfile
  tmpfile=$(mktemp)
  result=$(docker exec "$PROBE_CTR" wget -qO- --timeout=5 "$url" 2>&1 || true)
  printf "%s" "$result" > "$tmpfile"
  if grep -qE "$match_re" "$tmpfile"; then
    pass "$label"
  else
    fail "$label" "$(head -c 80 "$tmpfile")"
  fi
  rm -f "$tmpfile"
}

check_internal "Prometheus healthy"  "http://prometheus:9090/-/healthy" "Healthy"
check_internal "Alertmanager healthy" "http://alertmanager:9093/-/healthy" "OK"
check_internal "Grafana health"     "http://grafana:3000/api/health" '"ok"|"database"'
check_internal "postgres-exporter metrics" "http://postgres-exporter:9187/metrics" "pg_|go_"
check_internal "redis-exporter metrics" "http://redis-exporter:9121/metrics" "redis_|go_"
check_internal "backup-exporter health" "http://backup-exporter:9188/health" "OK|ok|alive"
echo ""

# ── 3. Prometheus targets ──

echo "3. Prometheus targets:"

TARGETS=$(docker exec "$PROBE_CTR" wget -qO- --timeout=5 "http://prometheus:9090/api/v1/targets" 2>&1 || echo "{}")
EXPECTED_JOBS="convox-backend convox-postgres convox-redis convox-traefik prometheus convox-backup"

for job in $EXPECTED_JOBS; do
  health=$(echo "$TARGETS" | python3 -c "
import json,sys
data = json.load(sys.stdin)
targets = data.get('data',{}).get('activeTargets',[])
match = [t for t in targets if t.get('labels',{}).get('job')=='$job']
if not match:
    print('not_found')
elif match[0]['health'] == 'up':
    print('up')
else:
    print('down')
" 2>/dev/null || echo "error")
  case "$health" in
    up)        pass "target $job (up)" ;;
    down)      fail "target $job" "down" ;;
    not_found) fail "target $job" "not found in targets" ;;
    *)         fail "target $job" "$health" ;;
  esac
done
echo ""

# ── 4. Alert rules ──

echo "4. Alert rules:"

RULES=$(docker exec "$PROBE_CTR" wget -qO- --timeout=5 "http://prometheus:9090/api/v1/rules?type=alert" 2>&1 || echo "{}")
ALERT_COUNT=$(echo "$RULES" | python3 -c "
import json,sys
data = json.load(sys.stdin)
groups = data.get('data',{}).get('groups',[])
count = sum(len(g.get('rules',[])) for g in groups)
print(count)
" 2>/dev/null || echo "0")

if [ "$ALERT_COUNT" -ge 6 ]; then
  pass "$ALERT_COUNT alert rules active"
else
  fail "alert rules" "only $ALERT_COUNT active (expected >= 6)"
fi

EXPECTED_ALERTS="APIHighErrorRate APIDown PostgresDown RedisDown HighDatabaseConnections HighRedisMemory BackupStale BackupMissing"
for alert in $EXPECTED_ALERTS; do
  state=$(echo "$RULES" | python3 -c "
import json,sys
data = json.load(sys.stdin)
groups = data.get('data',{}).get('groups',[])
rules = [r for g in groups for r in g.get('rules',[])]
match = [r for r in rules if r.get('name')=='$alert']
if not match:
    print('not_found')
else:
    print(match[0].get('health','unknown'))
" 2>/dev/null || echo "error")
  case "$state" in
    ok|unknown) pass "rule $alert (loaded)" ;;
    not_found)  fail "rule $alert" "not found in Prometheus" ;;
    *)          warn "rule $alert" "state=$state" ;;
  esac
done
echo ""

# ── 5. Alertmanager status ──

echo "5. Alertmanager status:"

AM_STATUS=$(docker exec "$PROBE_CTR" wget -qO- --timeout=5 "http://alertmanager:9093/api/v2/status" 2>&1 || echo "{}")
AM_UP=$(echo "$AM_STATUS" | python3 -c "
import json,sys
data = json.load(sys.stdin)
print(data.get('cluster',{}).get('status','unknown'))
" 2>/dev/null || echo "error")

if [ "$AM_UP" = "ready" ]; then
  pass "Alertmanager cluster ready"
else
  fail "Alertmanager cluster" "status=$AM_UP"
fi

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="

if [ "$FAIL" -gt 0 ]; then
  echo -e "${RED}Verification FAILED${NC}"
  exit 1
else
  echo -e "${GREEN}All checks passed${NC}"
  exit 0
fi
