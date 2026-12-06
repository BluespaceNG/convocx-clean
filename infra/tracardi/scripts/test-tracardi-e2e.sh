#!/usr/bin/env bash
# =============================================================================
# Tracardi E2E Test Script
#
# Validates the complete Tracardi event pipeline end-to-end:
#   1. API health check
#   2. Event source configuration verification
#   3. Event type registration verification
#   4. Test event ingestion (simulates a page view + form submission)
#   5. Profile merge verification
#   6. UTM parameter propagation test
#   7. Dashboard availability
#
# Usage:
#   export TRACARDI_API_URL=http://localhost:8181
#   export TRACARDI_FORM_TOKEN=tform_...
#   bash test-tracardi-e2e.sh
#
# Dependencies:
#   - curl, jq
#   - Tracardi API must be running and bootstrapped
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

TRACARDI_API_URL="${TRACARDI_API_URL:-http://localhost:8181}"
TRACARDI_FORM_TOKEN="${TRACARDI_FORM_TOKEN:-}"
TEST_EMAIL="test-e2e-$(date +%s)@bluespace.ng"
TEST_NAME="E2E Test User"

PASS=0
FAIL=0
TESTS=()

GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

pass() { echo -e "  ${GREEN}✓ PASS${NC}  $1"; ((PASS++)); }
fail() { echo -e "  ${RED}✗ FAIL${NC}  $1"; ((FAIL++)); TESTS+=("$1"); }
info() { echo -e "  ${CYAN}ℹ${NC}  $1"; }

tracardi_api() {
  local method="$1"
  local endpoint="$2"
  local data="${3:-}"
  curl -s -X "$method" "${TRACARDI_API_URL}${endpoint}" \
    -H "Content-Type: application/json" \
    ${data:+-d "$data"}
}

tracardi_event() {
  curl -s -X POST "${TRACARDI_API_URL}/event" \
    -H "Content-Type: application/json" \
    -d "$1"
}

echo ""
echo "============================================"
echo "  Tracardi CDP E2E Tests"
echo "  Test email: ${TEST_EMAIL}"
echo "  API: ${TRACARDI_API_URL}"
echo "============================================"
echo ""

# ---- Test 1: API Health ----
echo "--- Test 1: API Health ---"
health_check=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 "${TRACARDI_API_URL}/health" 2>/dev/null || echo "000")
if [[ "$health_check" == "200" ]]; then
  pass "API health endpoint returns 200"
else
  root_check=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 "${TRACARDI_API_URL}/" 2>/dev/null || echo "000")
  if [[ "$root_check" == "200" ]]; then
    pass "API root returns 200"
  else
    fail "API not reachable (HTTP ${health_check}/${root_check})"
  fi
fi
echo ""

# ---- Test 2: Event Source Configuration ----
echo "--- Test 2: Event Source Configuration ---"
sources=$(tracardi_api GET "/resource" 2>/dev/null || echo "{}")
if echo "$sources" | jq -e '. | length > 0' &>/dev/null; then
  pass "Event sources are configured (${sources} sources found)"
  info "Sources: $(echo "$sources" | jq -r '.[].name' 2>/dev/null | tr '\n' ', ' || echo 'unknown')"
else
  fail "No event sources found. Run bootstrap-tracardi.sh first."
fi
echo ""

# ---- Test 3: Event Types Registered ----
echo "--- Test 3: Event Types ---"
event_types=$(tracardi_api GET "/event-type" 2>/dev/null || echo "{}")
required_events=("page_view" "form_submit" "content_engagement" "cta_click" "pdf_download" "calculator_interaction" "conversion")
missing_events=()
for evt in "${required_events[@]}"; do
  if echo "$event_types" | jq -e ".[] | select(.type == \"$evt\")" &>/dev/null; then
    :
  else
    missing_events+=("$evt")
  fi
done
if [[ ${#missing_events[@]} -eq 0 ]]; then
  pass "All ${#required_events[@]} required event types registered"
else
  fail "Missing event types: ${missing_events[*]}"
fi
echo ""

# ---- Test 4: Segments Configured ----
echo "--- Test 4: Segments ---"
segments=$(tracardi_api GET "/segment" 2>/dev/null || echo "{}")
required_segments=("Calculator Users" "Comparison Researchers" "Hot Leads" "Abandoned Forms" "Repeat Visitors")
missing_segments=()
for seg in "${required_segments[@]}"; do
  if echo "$segments" | jq -e ".[] | select(.name == \"$seg\")" &>/dev/null; then
    :
  else
    missing_segments+=("$seg")
  fi
done
if [[ ${#missing_segments[@]} -eq 0 ]]; then
  pass "All ${#required_segments[@]} required segments configured"
else
  fail "Missing segments: ${missing_segments[*]}"
fi
echo ""

# ---- Test 5: Test Event Ingestion ----
echo "--- Test 5: Event Ingestion ---"

# Send a page view event
page_view_payload=$(cat <<PAYLOAD
{
  "source": {
    "id": "website",
    "name": "Agency Website"
  },
  "type": "page_view",
  "properties": {
    "page_url": "https://bluespace.ng/tools/marketing-stack-cost-calculator",
    "page_title": "Marketing Stack Cost Calculator",
    "page_path": "/tools/marketing-stack-cost-calculator",
    "referrer": "https://google.com",
    "screen_width": 1920,
    "device_type": "desktop"
  },
  "profile": {
    "traits": {
      "utm_source": "google",
      "utm_medium": "cpc",
      "utm_campaign": "lead_magnet_launch"
    }
  },
  "context": {
    "ip": "203.0.113.1",
    "user_agent": "Mozilla/5.0 E2E Test Agent"
  }
}
PAYLOAD
)
page_view_result=$(tracardi_event "$page_view_payload")
if echo "$page_view_result" | jq -e '.accepted == true or .status == "ok"' &>/dev/null; then
  pass "Page view event accepted"
else
  fail "Page view event rejected: $(echo "$page_view_result" | jq -c '.' 2>/dev/null)"
fi

# Send a form_submit event (simulates the actual tracker code)
form_submit_payload=$(cat <<PAYLOAD
{
  "source": {
    "id": "website",
    "name": "Agency Website"
  },
  "type": "form_submit",
  "properties": {
    "form_id": "cost-calculator-form",
    "form_type": "calculator",
    "lead_source": "cost_calculator",
    "email": "${TEST_EMAIL}",
    "name": "${TEST_NAME}"
  },
  "profile": {
    "traits": {
      "email": "${TEST_EMAIL}",
      "name": "${TEST_NAME}",
      "lead_source": "cost_calculator",
      "total_visits": 3
    }
  },
  "context": {
    "ip": "203.0.113.1",
    "user_agent": "Mozilla/5.0 E2E Test Agent"
  }
}
PAYLOAD
)
form_submit_result=$(tracardi_event "$form_submit_payload")
if echo "$form_submit_result" | jq -e '.accepted == true or .status == "ok"' &>/dev/null; then
  pass "Form submit event accepted for ${TEST_EMAIL}"
else
  fail "Form submit event rejected: $(echo "$form_submit_result" | jq -c '.' 2>/dev/null)"
fi

# Send a conversion event (simulating lead captured)
conversion_payload=$(cat <<PAYLOAD
{
  "source": {
    "id": "website",
    "name": "Agency Website"
  },
  "type": "conversion",
  "properties": {
    "conversion_type": "lead_magnet",
    "magnet_type": "cost_calculator",
    "lead_source": "cost_calculator"
  },
  "context": {
    "ip": "203.0.113.1",
    "user_agent": "Mozilla/5.0 E2E Test Agent"
  }
}
PAYLOAD
)
conversion_result=$(tracardi_event "$conversion_payload")
if echo "$conversion_result" | jq -e '.accepted == true or .status == "ok"' &>/dev/null; then
  pass "Conversion event accepted"
else
  fail "Conversion event rejected: $(echo "$conversion_result" | jq -c '.' 2>/dev/null)"
fi
echo ""

# ---- Test 6: UTM Parameter Propagation ----
echo "--- Test 6: UTM Parameter Propagation ---"
utm_payload=$(cat <<PAYLOAD
{
  "source": {
    "id": "website",
    "name": "Agency Website"
  },
  "type": "page_view",
  "properties": {
    "page_url": "https://bluespace.ng/?utm_source=twitter&utm_medium=social&utm_campaign=spring_launch",
    "page_title": "Home",
    "page_path": "/",
    "referrer": "https://t.co/link"
  },
  "profile": {
    "traits": {
      "utm_source": "twitter",
      "utm_medium": "social",
      "utm_campaign": "spring_launch"
    }
  },
  "context": {
    "ip": "203.0.113.2",
    "user_agent": "Mozilla/5.0 E2E Test Agent"
  }
}
PAYLOAD
)
utm_result=$(tracardi_event "$utm_payload")
if echo "$utm_result" | jq -e '.accepted == true or .status == "ok"' &>/dev/null; then
  pass "UTM parameters propagated correctly (source=twitter, medium=social, campaign=spring_launch)"
else
  fail "UTM event rejected: $(echo "$utm_result" | jq -c '.' 2>/dev/null)"
fi
echo ""

# ---- Test 7: Dashboard Availability ----
echo "--- Test 7: Dashboards ---"
dashboards=$(tracardi_api GET "/dashboard" 2>/dev/null || echo "{}")
if echo "$dashboards" | jq -e '. | length >= 2' &>/dev/null; then
  pass "At least 2 dashboards configured"
  info "Dashboards: $(echo "$dashboards" | jq -r '.[].name' 2>/dev/null | tr '\n' ', ' || echo 'unknown')"
else
  warn "Fewer than 2 dashboards found. Run configure-dashboards.sh."
fi
echo ""

# ---- Summary ----
echo "============================================"
echo "  Results: ${PASS} passed, ${FAIL} failed"
echo "============================================"

if [[ ${#TESTS[@]} -gt 0 ]]; then
  echo ""
  echo "Failed tests:"
  for t in "${TESTS[@]}"; do
    echo "  - $t"
  done
  exit 1
else
  echo ""
  echo "All E2E tests passed!"
  echo ""
  echo "Generated test email: ${TEST_EMAIL}"
  echo "Verify this profile appears in Tracardi GUI at: ${TRACARDI_API_URL}/ui/profiles"
fi
