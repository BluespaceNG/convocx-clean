#!/usr/bin/env bash
# =============================================================================
# Tracardi Bootstrap Script
#
# Automates Tracardi CDP platform configuration after initial setup:
#   1. Event sources (website, website-forms, n8n-scoring)
#   2. Event types (page_view, form_interaction, lead_submitted, etc.)
#   3. Profile merge rules and TTL
#   4. Segments for lead qualification
#   5. Dashboard configuration
#
# Usage:
#   export TRACARDI_API_URL=http://localhost:8181
#   export TRACARDI_API_TOKEN=your-token
#   bash bootstrap-tracardi.sh
#
# Dependencies:
#   - curl, jq
#   - Tracardi API must be running (docker compose up)
#   - First-time GUI setup completed at http://localhost:8787
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_DIR="$(dirname "$SCRIPT_DIR")"

# ---- Configuration ----
TRACARDI_API_URL="${TRACARDI_API_URL:-http://localhost:8181}"
TRACARDI_API_TOKEN="${TRACARDI_API_TOKEN:-}"

# Generated tokens for event sources (auto-generated if empty)
TRACARDI_FORM_TOKEN="${TRACARDI_FORM_TOKEN:-tform_$(openssl rand -hex 16)}" # skylos: ignore[SKY-S101] generated at runtime from openssl, no literal secret
TRACARDI_N8N_TOKEN="${TRACARDI_N8N_TOKEN:-tn8n_$(openssl rand -hex 16)}" # skylos: ignore[SKY-S101] generated at runtime from openssl, no literal secret

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

log_info()  { echo -e "${GREEN}[INFO]${NC}  $*"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC}  $*"; }
log_error() { echo -e "${RED}[ERROR]${NC} $*"; }

# ---- Auth Header ----
auth_header() {
  if [[ -n "$TRACARDI_API_TOKEN" ]]; then
    echo "-H 'Authorization: Bearer ${TRACARDI_API_TOKEN}'"
  else
    echo ""
  fi
}

# ---- API Helpers ----
tracardi_api() {
  local method="$1"
  local endpoint="$2"
  local data="${3:-}"
  local url="${TRACARDI_API_URL}${endpoint}"

  if [[ -n "$data" ]]; then
    curl -s -X "$method" "$url" \
      -H "Content-Type: application/json" \
      $(auth_header) \
      -d "$data"
  else
    curl -s -X "$method" "$url" \
      -H "Content-Type: application/json" \
      $(auth_header)
  fi
}

check_api_health() {
  log_info "Checking Tracardi API health at ${TRACARDI_API_URL}..."
  local response
  response=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 "${TRACARDI_API_URL}/health" 2>/dev/null || echo "000")
  if [[ "$response" != "200" ]]; then
    log_warn "Health endpoint returned ${response}. Trying root..."
    response=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 "${TRACARDI_API_URL}/" 2>/dev/null || echo "000")
    if [[ "$response" != "200" ]]; then
      log_error "Tracardi API is not reachable at ${TRACARDI_API_URL} (HTTP ${response})"
      log_error "Ensure Tracardi is running: cd infra && docker compose up -d tracardi tracardi-es tracardi-redis"
      log_error "Complete first-time GUI setup at http://localhost:8787 before running this script."
      exit 1
    fi
  fi
  log_info "Tracardi API is healthy."
}

# =============================================================================
# STEP 1: Create Event Sources
# =============================================================================
create_event_sources() {
  log_info "=== Step 1: Creating Event Sources ==="

  # Source 1: Website (client-side tracking)
  log_info "Creating event source: website (client-side)..."
  local website_payload
  website_payload=$(cat <<'PAYLOAD'
{
  "name": "Agency Website",
  "source_type": "web",
  "description": "Client-side tracking from website pages (page views, form_submit, content engagement)",
  "config": {
    "allowed_domains": ["bluespace.ng", "www.bluespace.ng"],
    "cors_origins": ["https://bluespace.ng", "https://www.bluespace.ng", "https://bluespace.technology", "https://www.bluespace.technology"],
    "session_ttl_seconds": 1800,
    "profile_merge_strategy": "email"
  },
  "tags": ["website", "client-side"]
}
PAYLOAD
  )
  local website_result
  website_result=$(tracardi_api POST "/resource" "$website_payload")
  echo "  -> $website_result"

  # Source 2: Website Forms (server-side webhook from n8n)
  log_info "Creating event source: website-forms (server-side)..."
  local forms_payload
  forms_payload=$(cat <<PAYLOAD
{
  "name": "Website Lead Forms",
  "source_type": "webhook",
  "description": "Server-side event ingestion from n8n workflow (form submissions, lead scoring)",
  "config": {
    "auth_token": "${TRACARDI_FORM_TOKEN}",
    "rate_limit_per_minute": 60,
    "profile_merge_strategy": "email"
  },
  "tags": ["forms", "server-side", "n8n"]
}
PAYLOAD
  )
  local forms_result
  forms_result=$(tracardi_api POST "/resource" "$forms_payload")
  echo "  -> $forms_result"

  # Source 3: n8n Scoring Engine (server-side)
  log_info "Creating event source: n8n-scoring (lead scoring)..."
  local n8n_payload
  n8n_payload=$(cat <<PAYLOAD
{
  "name": "n8n Scoring Engine",
  "source_type": "webhook",
  "description": "Server-side events from n8n lead scoring and routing",
  "config": {
    "auth_token": "${TRACARDI_N8N_TOKEN}",
    "rate_limit_per_minute": 120
  },
  "tags": ["n8n", "scoring", "server-side"]
}
PAYLOAD
  )
  local n8n_result
  n8n_result=$(tracardi_api POST "/resource" "$n8n_payload")
  echo "  -> $n8n_result"

  log_info "Event sources created."
  log_info "Form token: ${TRACARDI_FORM_TOKEN}"
  log_info "n8n token:  ${TRACARDI_N8N_TOKEN}"
}

# =============================================================================
# STEP 2: Create Event Types
# =============================================================================
create_event_types() {
  log_info "=== Step 2: Creating Event Types ==="

  local events
  events=$(cat <<'PAYLOAD'
{
  "event_types": [
    {
      "type": "page_view",
      "name": "Page View",
      "description": "Fired when a visitor loads a page",
      "properties": {
        "page_url": {"type": "string", "required": true},
        "page_title": {"type": "string"},
        "page_path": {"type": "string", "required": true},
        "referrer": {"type": "string"},
        "screen_width": {"type": "integer"},
        "device_type": {"type": "string", "enum": ["mobile", "tablet", "desktop"]}
      }
    },
    {
      "type": "form_submit",
      "name": "Form Submit",
      "description": "Fired when a website form is submitted (contact, calculator, comparison download)",
      "properties": {
        "form_id": {"type": "string"},
        "form_type": {"type": "string", "enum": ["contact", "calculator", "comparison_download"]},
        "lead_source": {"type": "string"},
        "email": {"type": "string", "format": "email"},
        "name": {"type": "string"}
      }
    },
    {
      "type": "content_engagement",
      "name": "Content Engagement",
      "description": "User engagement with content (scroll depth, time on page)",
      "properties": {
        "action": {"type": "string", "enum": ["scroll_25", "scroll_50", "scroll_75", "scroll_100"]},
        "content_type": {"type": "string"},
        "content_id": {"type": "string"}
      }
    },
    {
      "type": "cta_click",
      "name": "CTA Click",
      "description": "Click on a call-to-action button or element",
      "properties": {
        "cta_text": {"type": "string"},
        "cta_href": {"type": "string"}
      }
    },
    {
      "type": "pdf_download",
      "name": "PDF Download",
      "description": "Download of a PDF resource",
      "properties": {
        "document_name": {"type": "string"},
        "lead_source": {"type": "string"}
      }
    },
    {
      "type": "calculator_interaction",
      "name": "Calculator Interaction",
      "description": "Step-by-step interaction with the cost calculator",
      "properties": {
        "calculator_type": {"type": "string"},
        "step": {"type": "string"},
        "inputs": {"type": "object"}
      }
    },
    {
      "type": "conversion",
      "name": "Conversion",
      "description": "A conversion event (lead captured, goal completed)",
      "properties": {
        "conversion_type": {"type": "string", "enum": ["lead_magnet", "lead_magnet_thank_you"]},
        "magnet_type": {"type": "string", "enum": ["cost_calculator", "comparison_guide"]},
        "lead_source": {"type": "string"}
      }
    }
  ]
}
PAYLOAD
  )

  local result
  result=$(tracardi_api POST "/event-type" "$events")
  echo "  -> $result"
  log_info "Event types created."
}

# =============================================================================
# STEP 3: Configure Profile Merge Rules and TTL
# =============================================================================
configure_profile_settings() {
  log_info "=== Step 3: Configuring Profile Settings ==="

  # Configure website_visitor profile type with merge rules
  local profile_payload
  profile_payload=$(cat <<'PAYLOAD'
{
  "name": "website_visitor",
  "description": "Default profile for anonymous website visitors",
  "merge_strategy": "email",
  "traits": {
    "email": {"type": "string", "format": "email"},
    "name": {"type": "string"},
    "company": {"type": "string"},
    "phone": {"type": "string"},
    "lead_score": {"type": "integer", "default": 0},
    "lead_tier": {"type": "string", "enum": ["cold", "lukewarm", "warm", "hot"], "default": "cold"},
    "lead_source": {"type": "string"},
    "budget_range": {"type": "string"},
    "timeline": {"type": "string"},
    "pages_visited": {"type": "array"},
    "forms_submitted": {"type": "array"},
    "content_interests": {"type": "array"},
    "utm_source": {"type": "string"},
    "utm_medium": {"type": "string"},
    "utm_campaign": {"type": "string"},
    "total_visits": {"type": "integer", "default": 0},
    "first_seen": {"type": "string", "format": "date-time"},
    "last_seen": {"type": "string", "format": "date-time"}
  },
  "ttl_days": 365
}
PAYLOAD
  )

  local result
  result=$(tracardi_api POST "/profile-type" "$profile_payload")
  echo "  -> $result"
  log_info "Profile settings configured (merge by email, 365-day TTL)."
}

# =============================================================================
# STEP 4: Create Segments
# =============================================================================
create_segments() {
  log_info "=== Step 4: Creating Segments ==="

  local segments
  segments=$(cat <<'PAYLOAD'
{
  "segments": [
    {
      "name": "Calculator Users",
      "description": "Visitors who used the cost calculator lead magnet",
      "condition": "lead_source == 'cost_calculator'",
      "tags": ["calculator", "lead-magnet", "high-intent"]
    },
    {
      "name": "Comparison Researchers",
      "description": "Visitors who downloaded the comparison guide",
      "condition": "lead_source == 'comparison_guide'",
      "tags": ["comparison", "lead-magnet", "educational"]
    },
    {
      "name": "Hot Leads",
      "description": "High-scoring leads ready for immediate sales outreach",
      "condition": "lead_tier == 'hot'",
      "tags": ["sales", "priority", "high-value"]
    },
    {
      "name": "Abandoned Forms",
      "description": "Users who started but did not complete a form (requires form_interaction tracking code - not yet implemented)",
      "condition": "false",
      "tags": ["retargeting", "recovery", "forms", "future"]
    },
    {
      "name": "Repeat Visitors",
      "description": "Visitors with 3 or more sessions",
      "condition": "total_visits >= 3",
      "tags": ["loyalty", "engagement", "re-engagement"]
    }
  ]
}
PAYLOAD
  )

  local result
  result=$(tracardi_api POST "/segment" "$segments")
  echo "  -> $result"
  log_info "Segments created."
}

# =============================================================================
# STEP 5: Export Tokens to .env
# =============================================================================
export_tokens() {
  log_info "=== Step 5: Exporting Tokens ==="

  local env_file="${SCRIPT_DIR}/../../.env"
  if [[ -f "$env_file" ]]; then
    # Check if tokens already exist
    if grep -q "TRACARDI_FORM_TOKEN=" "$env_file" && ! grep -q "TRACARDI_FORM_TOKEN=$" "$env_file"; then
      log_info "TRACARDI_FORM_TOKEN already set in .env, skipping."
    else
      if grep -q "TRACARDI_FORM_TOKEN=" "$env_file"; then
        sed -i "s/TRACARDI_FORM_TOKEN=.*/TRACARDI_FORM_TOKEN=${TRACARDI_FORM_TOKEN}/" "$env_file"
      else
        echo "# Tracardi Tokens (generated by bootstrap)" >> "$env_file"
        echo "TRACARDI_FORM_TOKEN=${TRACARDI_FORM_TOKEN}" >> "$env_file"
        echo "TRACARDI_N8N_TOKEN=${TRACARDI_N8N_TOKEN}" >> "$env_file"
      fi
      log_info "Tokens written to ${env_file}"
    fi
  else
    log_warn ".env not found at ${env_file}. Save these tokens manually:"
    echo "  TRACARDI_FORM_TOKEN=${TRACARDI_FORM_TOKEN}"
    echo "  TRACARDI_N8N_TOKEN=${TRACARDI_N8N_TOKEN}"
  fi
}

# =============================================================================
# Main Execution
# =============================================================================
main() {
  echo ""
  echo "============================================="
  echo "  Tracardi CDP Bootstrap Script"
  echo "  API: ${TRACARDI_API_URL}"
  echo "============================================="
  echo ""

  check_api_health

  echo ""
  create_event_sources

  echo ""
  create_event_types

  echo ""
  configure_profile_settings

  echo ""
  create_segments

  echo ""
  export_tokens

  echo ""
  echo "============================================="
  echo "  Tracardi CDP Bootstrap Complete!"
  echo "============================================="
  echo ""
  echo "Next steps:"
  echo "  1. Verify configuration in Tracardi GUI at ${TRACARDI_API_URL}"
  echo "  2. Update landing pages with CORS origins if needed"
  echo "  3. Run E2E tests: bash ${SCRIPT_DIR}/test-tracardi-e2e.sh"
  echo ""
  echo "Generated tokens (save securely):"
  echo "  TRACARDI_FORM_TOKEN=${TRACARDI_FORM_TOKEN}"
  echo "  TRACARDI_N8N_TOKEN=${TRACARDI_N8N_TOKEN}"
}

main
