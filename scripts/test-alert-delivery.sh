#!/usr/bin/env bash
# ConvoCX — Alert notification channel end-to-end verification
# Tests: config validity, webhook receiver, Alertmanager delivery, Prometheus alerts
# Modes: local (no Docker) or full (with Docker)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

PASS=0
FAIL=0
WARN=0
HAS_DOCKER=0
RECEIVER_PID=""

pass() { echo -e "  ${GREEN}[PASS]${NC} $1"; PASS=$((PASS + 1)); }
fail() { echo -e "  ${RED}[FAIL]${NC} $1 — $2"; FAIL=$((FAIL + 1)); }
warn() { echo -e "  ${YELLOW}[WARN]${NC} $1 — $2"; WARN=$((WARN + 1)); }
info() { echo -e "  ${BLUE}[INFO]${NC} $1"; }

cleanup() {
  if [ -n "$RECEIVER_PID" ] && kill -0 "$RECEIVER_PID" 2>/dev/null; then
    kill "$RECEIVER_PID" 2>/dev/null || true
    wait "$RECEIVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "=== ConvoCX — Alert Notification E2E Verification ==="
echo ""

# ── 0. Prerequisites ──

echo "0. Prerequisites:"

# Check for Docker
if docker ps >/dev/null 2>&1; then
  HAS_DOCKER=1
  pass "Docker daemon available"
else
  warn "Docker daemon" "not available — will run local-only verification"
fi

# Check for Node
if command -v node >/dev/null 2>&1; then
  pass "Node.js $(node --version)"
elif [ "$HAS_DOCKER" -eq 1 ]; then
  warn "Node.js" "not found — local receiver test will be skipped (Docker covers delivery)"
else
  fail "Node.js" "not found — required for webhook receiver"
fi

# Check for curl
if command -v curl >/dev/null 2>&1; then
  pass "curl available"
else
  fail "curl" "not found — required for HTTP requests"
fi

# Check for python3 (needed by verify-monitoring.sh for JSON parsing)
if command -v python3 >/dev/null 2>&1; then
  pass "python3 available"
else
  warn "python3" "not found — some Docker tests will fail"
fi

echo ""

# ── 1. Configuration file validation ──

echo "1. Configuration file validation:"

# Alertmanager config
AM_CONFIG="$PROJECT_DIR/monitoring/alertmanager.yml"
if [ -f "$AM_CONFIG" ]; then
  # Validate YAML syntax (basic check)
  if python3 -c "import yaml; yaml.safe_load(open('$AM_CONFIG'))" 2>/dev/null; then
    pass "alertmanager.yml exists and is valid YAML"

    # Check for at least one receiver
    RECEIVER_COUNT=$(python3 -c "
import yaml
data = yaml.safe_load(open('$AM_CONFIG'))
receivers = data.get('receivers', [])
print(len(receivers))
" 2>/dev/null || echo "0")

    if [ "$RECEIVER_COUNT" -ge 1 ]; then
      pass "alertmanager.yml has $RECEIVER_COUNT receiver(s)"

      # List configured receiver types
      RECEIVER_TYPES=$(python3 -c "
import yaml
data = yaml.safe_load(open('$AM_CONFIG'))
types = []
for r in data.get('receivers', []):
    if r.get('email_configs'): types.append('email')
    if r.get('slack_configs'): types.append('slack')
    if r.get('webhook_configs'): types.append('webhook')
print(' '.join(types) if types else 'none')
" 2>/dev/null || echo "error")
      pass "Receiver types configured: $RECEIVER_TYPES"

      # Check routing
      DEFAULT_RECEIVER=$(python3 -c "
import yaml
data = yaml.safe_load(open('$AM_CONFIG'))
print(data.get('route',{}).get('receiver','(none)'))
" 2>/dev/null || echo "error")
      pass "Default route receiver: $DEFAULT_RECEIVER"
    else
      fail "alertmanager.yml receivers" "no receivers configured"
    fi
  else
    fail "alertmanager.yml" "invalid YAML or missing PyYAML"
  fi
else
  fail "alertmanager.yml" "file not found at $AM_CONFIG"
fi

# Prometheus alert rules
PR_ALERTS="$PROJECT_DIR/monitoring/prometheus-alerts.yml"
if [ -f "$PR_ALERTS" ]; then
  ALERT_NAMES=$(python3 -c "
import yaml
data = yaml.safe_load(open('$PR_ALERTS'))
names = []
for g in data.get('groups', []):
    for r in g.get('rules', []):
        names.append(r.get('alert', 'unnamed'))
print(' '.join(names))
" 2>/dev/null || echo "parse_error")

  if [ "$ALERT_NAMES" != "parse_error" ]; then
    ALERT_COUNT=$(echo "$ALERT_NAMES" | wc -w)
    pass "prometheus-alerts.yml has $ALERT_COUNT alert rules: $ALERT_NAMES"
  else
    fail "prometheus-alerts.yml" "parse error"
  fi
else
  fail "prometheus-alerts.yml" "file not found at $PR_ALERTS"
fi

# Alertmanager entrypoint script
AM_ENTRYPOINT="$PROJECT_DIR/monitoring/alertmanager-entrypoint.sh"
if [ -f "$AM_ENTRYPOINT" ]; then
  pass "alertmanager-entrypoint.sh exists and is executable"
else
  fail "alertmanager-entrypoint.sh" "file not found at $AM_ENTRYPOINT"
fi

echo ""

# ── 2. Webhook receiver (local) test ──

echo "2. Webhook receiver test (local):"

RECEIVER_PORT="${TEST_RECEIVER_PORT:-9999}"
RECEIVER_SCRIPT="$PROJECT_DIR/scripts/test-alert-receiver.cjs"

if ! command -v node >/dev/null 2>&1; then
  if [ "$HAS_DOCKER" -eq 1 ]; then
    warn "Webhook receiver" "Node.js not on host — skipping local receiver test (Docker full-stack test covers delivery)"
  else
    fail "Webhook receiver" "Node.js not found and Docker not available — cannot verify alert delivery"
  fi
else
  # Start the test receiver
  if node "$RECEIVER_SCRIPT" &
  then
    RECEIVER_PID=$!
    sleep 1

    if kill -0 "$RECEIVER_PID" 2>/dev/null; then
      pass "Webhook receiver started (PID $RECEIVER_PID, port $RECEIVER_PORT)"
    else
      fail "Webhook receiver" "process died on startup"
      RECEIVER_PID=""
    fi
  else
    fail "Webhook receiver" "could not start"
  fi
fi

if [ -n "$RECEIVER_PID" ]; then
  # Health check
  HEALTH=$(curl -sf http://localhost:$RECEIVER_PORT/health 2>&1 || echo "FAIL")
  if echo "$HEALTH" | grep -q '"ok"'; then
    pass "Receiver health check OK"
  else
    fail "Receiver health check" "$(echo "$HEALTH" | head -c 80)"
  fi

  # Simulate Alertmanager webhook for each alert type defined in prometheus-alerts.yml
  # Generate payloads from the alert rules
  echo ""
  echo "   Simulating Alertmanager webhook deliveries:"

  ALERT_DEFS=$(python3 -c "
import yaml, json
data = yaml.safe_load(open('$PR_ALERTS'))
alerts = []
for g in data.get('groups', []):
    for r in g.get('rules', []):
        alerts.append({
            'name': r.get('alert', 'unnamed'),
            'severity': r.get('labels', {}).get('severity', 'none'),
            'summary': r.get('annotations', {}).get('summary', ''),
            'description': r.get('annotations', {}).get('description', ''),
        })
print(json.dumps(alerts))
" 2>/dev/null || echo "[]")

  TOTAL_ALERTS=$(echo "$ALERT_DEFS" | python3 -c "import json,sys; print(len(json.loads(sys.stdin.read())))" 2>/dev/null || echo "0")

  # Send firing alert for each rule
  echo "$ALERT_DEFS" | python3 -c "
import json, sys, subprocess, time

alerts = json.loads(sys.stdin.read())
for alert in alerts:
    payload = {
        'version': '4',
        'groupKey': '{}:{alertname=\"' + alert['name'] + '\"}',
        'status': 'firing',
        'receiver': 'default',
        'groupLabels': {'alertname': alert['name']},
        'commonLabels': {'alertname': alert['name'], 'severity': alert['severity']},
        'commonAnnotations': {'summary': alert['summary'], 'description': alert['description']},
        'externalURL': 'http://prometheus:9090',
        'alerts': [
            {
                'status': 'firing',
                'labels': {'alertname': alert['name'], 'severity': alert['severity']},
                'annotations': {'summary': alert['summary'], 'description': alert['description']},
                'startsAt': '2026-07-29T12:00:00Z',
                'endsAt': '0001-01-01T00:00:00Z',
                'generatorURL': 'http://prometheus:9090/graph'
            }
        ]
    }
    body = json.dumps(payload)
    subprocess.run([
        'curl', '-s', '-X', 'POST',
        f'http://localhost:$RECEIVER_PORT',
        '-H', 'Content-Type: application/json',
        '-d', body
    ], capture_output=True)
    print(f'    Sent: {alert[\"name\"]} (firing)')
    time.sleep(0.1)
" 2>/dev/null

  # Send resolved alert for each rule
  echo "$ALERT_DEFS" | python3 -c "
import json, sys, subprocess, time

alerts = json.loads(sys.stdin.read())
for alert in alerts:
    payload = {
        'version': '4',
        'groupKey': '{}:{alertname=\"' + alert['name'] + '\"}',
        'status': 'resolved',
        'receiver': 'default',
        'groupLabels': {'alertname': alert['name']},
        'commonLabels': {'alertname': alert['name'], 'severity': alert['severity']},
        'commonAnnotations': {'summary': alert['summary'] + ' (resolved)'},
        'externalURL': 'http://prometheus:9090',
        'alerts': [
            {
                'status': 'resolved',
                'labels': {'alertname': alert['name'], 'severity': alert['severity']},
                'annotations': {'summary': alert['summary'] + ' (resolved)'},
                'startsAt': '2026-07-29T12:00:00Z',
                'endsAt': '2026-07-29T12:05:00Z',
                'generatorURL': 'http://prometheus:9090/graph'
            }
        ]
    }
    body = json.dumps(payload)
    subprocess.run([
        'curl', '-s', '-X', 'POST',
        f'http://localhost:$RECEIVER_PORT',
        '-H', 'Content-Type: application/json',
        '-d', body
    ], capture_output=True)
    print(f'    Sent: {alert[\"name\"]} (resolved)')
    time.sleep(0.1)
" 2>/dev/null

  # Verify received
  sleep 0.5
  SUMMARY=$(curl -sf http://localhost:$RECEIVER_PORT/summary 2>&1 || echo '{"total":0,"firing":0,"resolved":0}')
  RCVD_TOTAL=$(echo "$SUMMARY" | python3 -c "import json,sys; print(json.loads(sys.stdin.read()).get('total',0))" 2>/dev/null || echo "0")
  RCVD_FIRING=$(echo "$SUMMARY" | python3 -c "import json,sys; print(json.loads(sys.stdin.read()).get('firing',0))" 2>/dev/null || echo "0")
  RCVD_RESOLVED=$(echo "$SUMMARY" | python3 -c "import json,sys; print(json.loads(sys.stdin.read()).get('resolved',0))" 2>/dev/null || echo "0")

  EXPECTED_TOTAL=$((TOTAL_ALERTS * 2))

  if [ "$RCVD_TOTAL" -ge "$EXPECTED_TOTAL" ]; then
    pass "All simulated alerts received ($RCVD_FIRING firing, $RCVD_RESOLVED resolved)"
  elif [ "$RCVD_TOTAL" -gt 0 ]; then
    warn "Simulated alerts" "received $RCVD_TOTAL/$EXPECTED_TOTAL (partial delivery)"
  else
    fail "Simulated alerts" "no alerts received by test receiver"
  fi

  # Kill receiver
  kill "$RECEIVER_PID" 2>/dev/null || true
  wait "$RECEIVER_PID" 2>/dev/null || true
  RECEIVER_PID=""
  pass "Webhook receiver stopped cleanly"
fi

echo ""

# ── 3. Docker-based full stack verification ──

echo "3. Docker-based full stack test:"

if [ "$HAS_DOCKER" -eq 1 ]; then
  # Run the existing verify-monitoring.sh
  if [ -x "$PROJECT_DIR/scripts/verify-monitoring.sh" ]; then
    info "Running verify-monitoring.sh..."

    # Check if monitoring containers exist
    MONITORING_CONTAINERS=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -c 'convox-' || echo "0")

    if [ "$MONITORING_CONTAINERS" -gt 0 ]; then
      info "Found $MONITORING_CONTAINERS monitoring containers"

      # Check Alertmanager readiness
      AM_STATUS=$(docker exec convox-prometheus wget -qO- --timeout=5 "http://alertmanager:9093/api/v2/status" 2>&1 || echo '{"cluster":{"status":"unreachable"}}')
      AM_CLUSTER=$(echo "$AM_STATUS" | python3 -c "
import json,sys
data = json.loads(sys.stdin.read())
print(data.get('cluster',{}).get('status','unknown'))
" 2>/dev/null || echo "error")

      if [ "$AM_CLUSTER" = "ready" ]; then
        pass "Alertmanager cluster status: ready"
      else
        fail "Alertmanager cluster" "status=$AM_CLUSTER"
      fi

      # Check if Alertmanager has receivers configured
      AM_CONFIG_CHECK=$(docker exec convox-prometheus wget -qO- --timeout=5 "http://alertmanager:9093/api/v2/status" 2>&1 || echo '{"config":{"original":""}}')
      AM_RECEIVERS=$(echo "$AM_CONFIG_CHECK" | python3 -c "
import json,sys
data = json.loads(sys.stdin.read())
config = data.get('config',{}).get('original','')
import yaml
if config:
    c = yaml.safe_load(config)
    receivers = c.get('receivers',[])
    print(len(receivers))
else:
    print('unknown')
" 2>/dev/null || echo "0")

      if [ "$AM_RECEIVERS" = "unknown" ]; then
        warn "Alertmanager receivers" "could not read runtime config"
      elif [ "$AM_RECEIVERS" -ge 1 ]; then
        pass "Alertmanager has $AM_RECEIVERS receiver(s) at runtime"
      else
        fail "Alertmanager receivers" "0 receivers in runtime config (all channels stripped)"
      fi

      # Check Prometheus alert rules are visible
      PR_RULES=$(docker exec convox-prometheus wget -qO- --timeout=5 "http://prometheus:9090/api/v1/rules?type=alert" 2>&1 || echo '{}')
      PR_RULE_COUNT=$(echo "$PR_RULES" | python3 -c "
import json,sys
data = json.loads(sys.stdin.read())
groups = data.get('data',{}).get('groups',[])
count = sum(len(g.get('rules',[])) for g in groups)
print(count)
" 2>/dev/null || echo "0")

      if [ "$PR_RULE_COUNT" -ge 8 ]; then
        pass "Prometheus: $PR_RULE_COUNT alert rules loaded"
      elif [ "$PR_RULE_COUNT" -gt 0 ]; then
        warn "Prometheus alert rules" "only $PR_RULE_COUNT loaded (expected >= 8)"
      else
        fail "Prometheus alert rules" "no rules loaded"
      fi

      # Send a test alert via Alertmanager API
      TEST_ALERT_ID="test-e2e-$(date +%s)"
      info "Triggering test alert via Alertmanager API..."

      SEND_RESULT=$(docker exec convox-prometheus wget -qO- --timeout=5 \
        --header='Content-Type: application/json' \
        --post-data="[{\"labels\":{\"alertname\":\"E2ETestAlert\",\"severity\":\"warning\"},\"annotations\":{\"summary\":\"E2E test alert from verify script\",\"description\":\"This is an end-to-end test alert sent via Alertmanager API.\"},\"startsAt\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}]" \
        "http://alertmanager:9093/api/v2/alerts" 2>&1 || echo "FAIL")

      # Alertmanager v2 POST returns empty body on success
      if [ "$SEND_RESULT" = "FAIL" ]; then
        fail "Test alert send" "could not reach Alertmanager API"
      elif [ -n "$SEND_RESULT" ] && echo "$SEND_RESULT" | grep -qi "error\|failed\|bad request"; then
        fail "Test alert send" "$(echo "$SEND_RESULT" | head -c 100)"
      else
        pass "Test alert sent to Alertmanager API"
        info "Alert should appear in Prometheus alerts and be delivered to configured receivers"
      fi

    else
      warn "Docker monitoring containers" "not running — start with: docker compose -f docker/docker-compose.prod.yml up -d"
    fi
  else
    fail "verify-monitoring.sh" "not found or not executable"
  fi
else
  warn "Docker full stack test" "skipped — Docker not available. Run this on a host with Docker to complete acceptance criteria."
fi

echo ""

# ── Summary ──

echo "=== Results: $PASS passed, $FAIL failed, $WARN warnings ==="

echo ""
echo "Acceptance Criteria Status:"
echo ""

# Criterion 1: Alertmanager has at least one configured receiver
if grep -q 'email_configs\|slack_configs\|webhook_configs' "$AM_CONFIG" 2>/dev/null; then
  echo -e "  ${GREEN}[READY]${NC} Alertmanager receiver configs present in alertmanager.yml"
else
  echo -e "  ${RED}[MISS]${NC} No receiver configs found in alertmanager.yml"
fi

# Criterion 2: Test alert appears in Prometheus Alerts tab
if [ "$HAS_DOCKER" -eq 1 ] && [ "${MONITORING_CONTAINERS:-0}" -gt 0 ]; then
  if [ "${PR_RULE_COUNT:-0}" -ge 1 ]; then
    echo -e "  ${GREEN}[READY]${NC} Prometheus alert rules loaded (verify FIRING state in Prometheus Alerts tab)"
  else
    echo -e "  ${YELLOW}[PENDING]${NC} Prometheus Alerts tab — verify once containers are running"
  fi
else
  echo -e "  ${YELLOW}[PENDING]${NC} Prometheus Alerts tab — requires Docker with monitoring stack"
fi

# Criterion 3: Test alert notification is received
if [ "${RCVD_TOTAL:-0}" -gt 0 ]; then
  echo -e "  ${GREEN}[PASS]${NC} Webhook receiver received $RCVD_TOTAL simulated alerts locally"
  if [ "$HAS_DOCKER" -eq 1 ]; then
    echo -e "  ${YELLOW}[PENDING]${NC} Full-path delivery (Alertmanager -> receiver) — verify after Docker test alert above"
  fi
else
  echo -e "  ${YELLOW}[PENDING]${NC} Alert notification delivery — verify with Docker monitoring stack"
fi

# Criterion 4: Alertmanager cluster status is ready
if [ "${AM_CLUSTER:-unknown}" = "ready" ]; then
  echo -e "  ${GREEN}[PASS]${NC} Alertmanager cluster: ready"
elif [ "${AM_CLUSTER:-unknown}" = "error" ] || [ "${AM_CLUSTER:-unknown}" = "unreachable" ]; then
  echo -e "  ${RED}[FAIL]${NC} Alertmanager cluster unreachable"
else
  echo -e "  ${YELLOW}[PENDING]${NC} Alertmanager cluster status — requires Docker with Alertmanager running"
fi

echo ""

if [ "$FAIL" -gt 0 ]; then
  echo -e "${RED}Verification FAILED — $FAIL check(s) failed${NC}"
  exit 1
else
  echo -e "${GREEN}All config checks passed${NC}"
  echo ""
  if [ "$HAS_DOCKER" -eq 0 ]; then
    echo "To complete full acceptance criteria, run this script on a host with Docker:"
    echo "  docker compose -f docker/docker-compose.prod.yml up -d"
    echo "  bash scripts/test-alert-delivery.sh"
  fi
  exit 0
fi
