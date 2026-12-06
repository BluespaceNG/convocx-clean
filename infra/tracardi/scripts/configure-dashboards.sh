#!/usr/bin/env bash
# =============================================================================
# Tracardi Dashboard & Monitoring Configuration
#
# Creates:
#   1. Funnel dashboard: visit -> interact -> convert
#   2. Event stream view for real-time monitoring
#   3. Lead performance dashboard
#   4. Segment breakdown dashboard
#
# Usage:
#   export TRACARDI_API_URL=http://localhost:8181
#   bash configure-dashboards.sh
#
# Dependencies:
#   - curl, jq
#   - Tracardi API must be running and bootstrapped
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

TRACARDI_API_URL="${TRACARDI_API_URL:-http://localhost:8181}"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'
log_info()  { echo -e "${GREEN}[INFO]${NC}  $*"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC}  $*"; }

tracardi_api() {
  local method="$1"
  local endpoint="$2"
  local data="${3:-}"
  curl -s -X "$method" "${TRACARDI_API_URL}${endpoint}" \
    -H "Content-Type: application/json" \
    ${data:+-d "$data"}
}

# Dashboard 1: Visit -> Interact -> Convert funnel
create_funnel_dashboard() {
  log_info "Creating funnel dashboard: Visit -> Interact -> Convert..."

  local funnel_payload
  funnel_payload=$(cat <<'PAYLOAD'
{
  "name": "Lead Magnet Funnel",
  "description": "Visit -> Interact -> Convert funnel tracking lead magnet effectiveness",
  "type": "funnel",
  "config": {
    "steps": [
      {
        "name": "Page Views",
        "event_type": "page_view",
        "description": "Visitors who landed on a page",
        "color": "#3498db"
      },
      {
        "name": "Interactions",
        "event_type": "lead_magnet_interaction",
        "description": "Visitors who interacted with a lead magnet",
        "color": "#2ecc71"
      },
      {
        "name": "Conversions",
        "event_type": "conversion",
        "description": "Visitors who converted (submitted form)",
        "color": "#e74c3c"
      }
    ],
    "time_range_days": 30,
    "refresh_interval_seconds": 300
  },
  "tags": ["funnel", "conversion", "lead-magnet"]
}
PAYLOAD
  )
  local result
  result=$(tracardi_api POST "/dashboard" "$funnel_payload")
  echo "  -> $result"
}

# Dashboard 2: Real-time event stream
create_event_stream_dashboard() {
  log_info "Creating real-time event stream dashboard..."

  local stream_payload
  stream_payload=$(cat <<'PAYLOAD'
{
  "name": "Real-Time Event Stream",
  "description": "Live view of all incoming events across event sources",
  "type": "event_stream",
  "config": {
    "event_types": [
      "page_view",
      "form_interaction",
      "lead_submitted",
      "lead_magnet_interaction",
      "content_engagement",
      "cta_click",
      "pdf_download",
      "calculator_interaction",
      "conversion"
    ],
    "max_events_display": 100,
    "auto_refresh": true,
    "refresh_interval_seconds": 10,
    "show_raw_payload": false
  },
  "tags": ["monitoring", "real-time", "events"]
}
PAYLOAD
  )
  local result
  result=$(tracardi_api POST "/dashboard" "$stream_payload")
  echo "  -> $result"
}

# Dashboard 3: Lead performance metrics
create_lead_performance_dashboard() {
  log_info "Creating lead performance dashboard..."

  local lead_payload
  lead_payload=$(cat <<'PAYLOAD'
{
  "name": "Lead Performance",
  "description": "Lead acquisition metrics broken down by source and tier",
  "type": "metrics",
  "config": {
    "widgets": [
      {
        "title": "Leads by Source",
        "type": "pie_chart",
        "metric": "lead_source",
        "aggregation": "count",
        "time_range_days": 30
      },
      {
        "title": "Leads by Tier",
        "type": "bar_chart",
        "metric": "lead_tier",
        "aggregation": "count",
        "time_range_days": 30
      },
      {
        "title": "Leads Over Time",
        "type": "time_series",
        "event_type": "conversion",
        "aggregation": "count",
        "interval": "day",
        "time_range_days": 30
      },
      {
        "title": "Average Lead Score",
        "type": "gauge",
        "metric": "lead_score",
        "aggregation": "avg",
        "time_range_days": 30,
        "max_value": 100
      }
    ],
    "refresh_interval_seconds": 300
  },
  "tags": ["leads", "performance", "analytics"]
}
PAYLOAD
  )
  local result
  result=$(tracardi_api POST "/dashboard" "$lead_payload")
  echo "  -> $result"
}

# Dashboard 4: Segment breakdown
create_segment_dashboard() {
  log_info "Creating segment breakdown dashboard..."

  local segment_payload
  segment_payload=$(cat <<'PAYLOAD'
{
  "name": "Segment Overview",
  "description": "Breakdown of profiles by segment membership and activity",
  "type": "segment_breakdown",
  "config": {
    "segments": [
      "Calculator Users",
      "Comparison Researchers",
      "Hot Leads",
      "Abandoned Forms",
      "Repeat Visitors"
    ],
    "widgets": [
      {
        "title": "Segment Size",
        "type": "bar_chart",
        "metric": "profile_count",
        "time_range_days": 30
      },
      {
        "title": "Segment Growth",
        "type": "time_series",
        "metric": "profile_count",
        "interval": "day",
        "time_range_days": 30
      },
      {
        "title": "Conversion Rate by Segment",
        "type": "bar_chart",
        "metric": "conversion_rate",
        "time_range_days": 30
      }
    ],
    "refresh_interval_seconds": 300
  },
  "tags": ["segments", "audience", "breakdown"]
}
PAYLOAD
  )
  local result
  result=$(tracardi_api POST "/dashboard" "$segment_payload")
  echo "  -> $result"
}

main() {
  echo ""
  echo "============================================"
  echo "  Tracardi Dashboard Configuration"
  echo "  API: ${TRACARDI_API_URL}"
  echo "============================================"
  echo ""

  create_funnel_dashboard
  echo ""
  create_event_stream_dashboard
  echo ""
  create_lead_performance_dashboard
  echo ""
  create_segment_dashboard

  echo ""
  echo "============================================"
  echo "  Dashboards created successfully!"
  echo "============================================"
  echo ""
  echo "Access dashboards at: ${TRACARDI_API_URL}/ui/dashboards"
}

main
