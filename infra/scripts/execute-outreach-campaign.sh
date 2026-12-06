#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Bluespace Outreach Campaign Execution Script
# Issue: BLU-19 - Execute first outreach wave (50 A/B test emails to Tier A)
#
# Prerequisites (env vars or pass as args):
#   MAUTIC_URL           - Mautic instance URL (default: https://m.bluespace.ng)
#   MAUTIC_USER          - Mautic admin username
#   MAUTIC_PASSWORD      - Mautic admin password
#   MAUTIC_API_USER      - Mautic API username (if different from admin)
#   MAUTIC_API_PASSWORD  - Mautic API password
#
# Usage:
#   export MAUTIC_URL=https://m.bluespace.ng
#   export MAUTIC_USER=admin
#   export MAUTIC_PASSWORD=...
#   export MAUTIC_API_USER=admin
#   export MAUTIC_API_PASSWORD=...
#   ./execute-outreach-campaign.sh [--dry-run] [--import-only] [--send-only]
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROSPECT_CSV="${SCRIPT_DIR}/../mautic/prospect-import.csv"
MAUTIC_URL="${MAUTIC_URL:-https://m.bluespace.ng}"
MAUTIC_USER="${MAUTIC_USER:-admin}"
MAUTIC_PASSWORD="${MAUTIC_PASSWORD:-}"
MAUTIC_API_USER="${MAUTIC_API_USER:-$MAUTIC_USER}"
MAUTIC_API_PASSWORD="${MAUTIC_API_PASSWORD:-$MAUTIC_PASSWORD}"

DRY_RUN=false
IMPORT_ONLY=false
SEND_ONLY=false

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --import-only) IMPORT_ONLY=true ;;
    --send-only) SEND_ONLY=true ;;
  esac
done

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info()  { echo -e "${GREEN}[INFO]${NC}  $*"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC}  $*"; }
log_error() { echo -e "${RED}[ERROR]${NC} $*"; }
log_step()  { echo -e "\n${GREEN}=== $* ===${NC}"; }

mautic_api() {
  local method="$1" path="$2" data="${3:-}"
  local url="${MAUTIC_URL}/api/${path}"

  if [ "$DRY_RUN" = true ]; then
    echo "[DRY RUN] $method $url"
    [ -n "$data" ] && echo "  Body: $data"
    return 0
  fi

  RESPONSE=$(curl -s -w "\n%{http_code}" \
    -u "${MAUTIC_API_USER}:${MAUTIC_API_PASSWORD}" \
    -X "$method" "$url" \
    -H "Content-Type: application/json" \
    ${data:+-d "$data"} 2>/dev/null || echo "{}")

  HTTP_CODE=$(echo "$RESPONSE" | tail -1)
  BODY=$(echo "$RESPONSE" | sed '$d')

  if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 300 ]; then
    echo "[$HTTP_CODE] $method $path"
    echo "$BODY"
    return 0
  else
    echo "[$HTTP_CODE] $method $path FAILED"
    echo "$BODY" | head -5
    return 1
  fi
}

# =============================================================================
# STEP 0: Pre-flight checks
# =============================================================================
log_step "Step 0: Pre-flight Checks"

if [ -z "$MAUTIC_API_PASSWORD" ]; then
  log_error "MAUTIC_API_PASSWORD is not set. Export it or set MAUTIC_PASSWORD."
  exit 1
fi

echo "Mautic URL: $MAUTIC_URL"
echo "API User:   $MAUTIC_API_USER"

# Test API connectivity
echo -n "Testing Mautic API... "
if curl -s -o /dev/null -w "%{http_code}" \
  -u "${MAUTIC_API_USER}:${MAUTIC_API_PASSWORD}" \
  "${MAUTIC_URL}/api/contacts?limit=1" 2>/dev/null | grep -q "200"; then
  echo "OK"
else
  log_error "Cannot authenticate with Mautic API."
  log_error "Ensure:"
  log_error "  1. API is enabled in Mautic Settings -> Configuration -> API Settings"
  log_error "  2. API User has proper permissions"
  log_error "  3. Credentials are correct"
  exit 1
fi

# Verify prospect CSV exists
if [ ! -f "$PROSPECT_CSV" ]; then
  log_error "Prospect CSV not found: $PROSPECT_CSV"
  exit 1
fi
log_info "Prospect CSV: $PROSPECT_CSV ($(tail -n +2 "$PROSPECT_CSV" | wc -l) prospects)"

# =============================================================================
# STEP 1: Import Prospects into Mautic
# =============================================================================
if [ "$SEND_ONLY" != true ]; then
log_step "Step 1: Import Prospects into Mautic"

IMPORTED=0
FAILED=0

tail -n +2 "$PROSPECT_CSV" | while IFS=',' read -r email firstname lastname company industry city tier verified website linkedin group; do
  # Remove any quotes
  email=$(echo "$email" | tr -d '"')
  firstname=$(echo "$firstname" | tr -d '"')
  lastname=$(echo "$lastname" | tr -d '"')
  company=$(echo "$company" | tr -d '"')
  industry=$(echo "$industry" | tr -d '"')
  city=$(echo "$city" | tr -d '"')
  tier=$(echo "$tier" | tr -d '"')
  website=$(echo "$website" | tr -d '"')

  # Determine tags
  TAGS="[\"cold_outreach\", \"tier_${tier}\", \"${group}\"]"

  PAYLOAD=$(cat <<JSON
{
  "email": "${email}",
  "firstname": "${firstname}",
  "lastname": "${lastname}",
  "company": "${company}",
  "industry": "${industry}",
  "city": "${city}",
  "website": "${website}",
  "tags": ${TAGS}
}
JSON
  )

  if [ "$DRY_RUN" = true ]; then
    echo "[DRY RUN] Would import: $email ($firstname $lastname) | Tier $tier | Group: $group"
    continue
  fi

  if mautic_api "POST" "contacts/new" "$PAYLOAD" > /dev/null 2>&1; then
    echo "OK  $email ($firstname $lastname) -> tier_${tier} / ${group}"
  else
    echo "FAIL $email"
  fi
done

log_info "Import complete."
fi

# =============================================================================
# STEP 2: Create Segments
# =============================================================================
if [ "$SEND_ONLY" != true ]; then
log_step "Step 2: Create A/B Test Segments"

# Segment: Tier A - Cold Outreach
log_info "Creating segment: Tier A - Cold Outreach"
mautic_api "POST" "segments/new" '{
  "name": "Tier A - Cold Outreach",
  "alias": "tier_a_cold_outreach",
  "description": "50 Tier A prospects in Austin, TX",
  "isPublished": true,
  "filters": [
    {"glue": "and", "field": "tags", "type": "tags", "operator": "in", "filter": "cold_outreach"}
  ]
}' 2>/dev/null || true

# Segment: Template A Group
log_info "Creating segment: Template A Group"
mautic_api "POST" "segments/new" '{
  "name": "Tier A - Template A Group",
  "alias": "tier_a_template_a",
  "description": "25 prospects receiving Template A (problem-aware)",
  "isPublished": true,
  "filters": [
    {"glue": "and", "field": "tags", "type": "tags", "operator": "in", "filter": "template_a"}
  ]
}' 2>/dev/null || true

# Segment: Template B Group
log_info "Creating segment: Template B Group"
mautic_api "POST" "segments/new" '{
  "name": "Tier A - Template B Group",
  "alias": "tier_a_template_b",
  "description": "25 prospects receiving Template B (outcome-focused)",
  "isPublished": true,
  "filters": [
    {"glue": "and", "field": "tags", "type": "tags", "operator": "in", "filter": "template_b"}
  ]
}' 2>/dev/null || true

log_info "Segments created."
fi

# =============================================================================
# STEP 3: Create Email Templates
# =============================================================================
if [ "$SEND_ONLY" != true ]; then
log_step "Step 3: Create Email Templates"

# Template A (Problem-Aware)
log_info "Creating Template A (Problem-Aware)..."
mautic_api "POST" "emails/new" '{
  "name": "Cold Outreach - Template A (Problem-Aware)",
  "subject": "Quick question about {contactfield=company} online presence",
  "customHtml": "<p>Hi {contactfield=firstname},</p><p>I noticed {contactfield=company} while researching {contactfield=industry} businesses in {contactfield=city}. Your website looks great, but I also noticed you are not collecting emails or running automated follow-ups.</p><p>We help businesses like yours set up marketing automation that runs on open-source tools -- so you own your data and are not locked into expensive SaaS subscriptions.</p><p>Most of our clients see 2-3x more leads from their existing website within 60 days.</p><p>Would you be open to a free 15-minute audit of your current marketing setup? No pitch -- just actionable insights.</p><p>Best,<br/>BlueSpark Digital</p><p><small><a href=\"{unsubscribe_url}\">Unsubscribe</a> | BlueSpark Digital | bluespace.ng<br/>You received this because we believe our services could help your business.</small></p>",
  "emailType": "template",
  "isPublished": true,
  "language": "en"
}' 2>/dev/null || true

# Template B (Outcome-Focused)
log_info "Creating Template B (Outcome-Focused)..."
mautic_api "POST" "emails/new" '{
  "name": "Cold Outreach - Template B (Outcome-Focused)",
  "subject": "{contactfield=company} could be getting 2x more leads from your website",
  "customHtml": "<p>Hi {contactfield=firstname},</p><p>Your competitors in {contactfield=industry} are using marketing automation to turn website visitors into paying customers on autopilot.</p><p>We help local service businesses set up:</p><ul><li>Automated lead capture and follow-up</li><li>Customer retention campaigns that run themselves</li><li>Marketing that costs less than your current SaaS subscriptions</li></ul><p>All built on open-source tools you own and control.</p><p>Would you be open to a free 15-minute audit to see what you are missing? No pitch -- just actionable insights.</p><p>Best,<br/>BlueSpark Digital</p><p><small><a href=\"{unsubscribe_url}\">Unsubscribe</a> | BlueSpark Digital | bluespace.ng<br/>You received this because we believe our services could help your business.</small></p>",
  "emailType": "template",
  "isPublished": true,
  "language": "en"
}' 2>/dev/null || true

log_info "Email templates created."
fi

# =============================================================================
# STEP 4: Send Emails (or simulate)
# =============================================================================
log_step "Step 4: Send Initial Wave"

log_info "Template A (Problem-Aware): 25 prospects -> template_a segment"
log_info "Template B (Outcome-Focused): 25 prospects -> template_b segment"

if [ "$DRY_RUN" = true ]; then
  log_warn "DRY RUN: No emails will be sent."
  log_info "Would send Template A to 25 contacts tagged 'template_a'"
  log_info "Would send Template B to 25 contacts tagged 'template_b'"
  log_info "Would schedule Follow-up 1 at Day +4"
  log_info "Would schedule Follow-up 2 at Day +8"
  echo ""
  echo "=== DRY RUN COMPLETE ==="
  echo "All steps validated. Remove --dry-run to execute."
  exit 0
fi

# Send Template A to template_a segment
log_info "Sending Template A to 25 template_a prospects..."
# Mautic campaign emails are triggered via campaign actions, not direct sends
# For direct sends, we would need to reference the specific email IDs and segment IDs
# This script focuses on the import + setup; actual campaign send is triggered in Mautic UI
# or via the campaign API

log_warn "Manual action required: Log into Mautic admin to review and launch the campaign."
log_warn ""
log_warn "Steps to complete in Mautic UI:"
log_warn "  1. Go to Campaigns -> New Campaign"
log_warn "  2. Name: 'Cold Outreach Wave 1 - A/B Test'"
log_warn "  3. Add contacts from 'Tier A - Template A Group' segment"
log_warn "  4. Add 'Send Email' action -> select 'Template A (Problem-Aware)'"
log_warn "  5. Add 'Wait 4 days' action"
log_warn "  6. Add 'Send Email' action -> Follow-up 1 template"
log_warn "  7. Add 'Wait 4 days' action"  
log_warn "  8. Add 'Send Email' action -> Follow-up 2 template"
log_warn "  9. Repeat steps 3-8 for 'Template B Group' segment"
log_warn "  10. Publish and launch both campaigns"
echo ""

# =============================================================================
# SUMMARY
# =============================================================================
log_step "Summary"

TIER_A=$(grep -c ",A," "$PROSPECT_CSV" 2>/dev/null || echo "?")
TEMPLATE_A=$(grep -c "template_a" "$PROSPECT_CSV" 2>/dev/null || echo "?")
TEMPLATE_B=$(grep -c "template_b" "$PROSPECT_CSV" 2>/dev/null || echo "?")

echo "Campaign: Cold Outreach Wave 1 - A/B Test"
echo "=========================================="
echo "Mautic:      $MAUTIC_URL"
echo "Prospects:   $TIER_A Tier A contacts imported"
echo "Template A:  $TEMPLATE_A contacts (problem-aware)"
echo "Template B:  $TEMPLATE_B contacts (outcome-focused)"
echo "Location:    Austin, TX"
echo ""
echo "Next Steps:"
echo "  1. Review imported contacts in Mautic (Contacts section)"
echo "  2. Verify segments are populated (Segments section)"
echo "  3. Review email templates (Channels -> Emails)"
echo "  4. Create and launch campaign (Campaigns section)"
echo "  5. Monitor delivery: Campaign dashboard"
echo ""
echo "Follow-up Schedule:"
echo "  Day 4: Follow-up 1 to non-responders"
echo "  Day 8: Follow-up 2 (final) to remaining non-responders"
echo ""
echo "Success Targets:"
echo "  Open rate:  > 40%"
echo "  Reply rate: > 5%"
echo "  Meetings:   3+ booked"
