#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# HealthTech Discovery Outreach Execution Script
# Issue: CLO-9 - Recruit and complete HealthTech buyer discovery calls
#
# Prerequisites:
#   Infra stack running: `make -C infra up`
#   SMTP credentials configured in infra/.env
#   Mautic API credentials (env vars or pass manually)
#
# Prerequisite env vars:
#   MAUTIC_URL           (default: https://m.bluespace.ng)
#   MAUTIC_USER          (default: admin)
#   MAUTIC_PASSWORD
#   MAUTIC_API_USER
#   MAUTIC_API_PASSWORD
#
# Usage:
#   export MAUTIC_PASSWORD=...
#   export MAUTIC_API_PASSWORD=...
#   ./healthtech-discovery-outreach.sh [--dry-run]
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROSPECT_CSV="${SCRIPT_DIR}/../mautic/healthtech-prospects.csv"
MAUTIC_URL="${MAUTIC_URL:-https://m.bluespace.ng}"
MAUTIC_USER="${MAUTIC_USER:-admin}"
MAUTIC_API_USER="${MAUTIC_API_USER:-$MAUTIC_USER}"

DRY_RUN=false
[ "${1:-}" = "--dry-run" ] && DRY_RUN=true

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
log_info()  { echo -e "${GREEN}[INFO]${NC}  $*"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC}  $*"; }
log_error() { echo -e "${RED}[ERROR]${NC} $*"; }
log_step()  { echo -e "\n${GREEN}=== $* ===${NC}"; }

mautic_api() {
  local method="$1" path="$2" data="${3:-}"
  local url="${MAUTIC_URL}/api/${path}"
  [ "$DRY_RUN" = true ] && { echo "[DRY RUN] $method $url"; return 0; }

  local RESPONSE HTTP_CODE BODY
  RESPONSE=$(curl -s -w "\n%{http_code}" \
    -u "${MAUTIC_API_USER}:${MAUTIC_API_PASSWORD}" \
    -X "$method" "$url" \
    -H "Content-Type: application/json" \
    ${data:+-d "$data"} 2>/dev/null || echo "{}")

  HTTP_CODE=$(echo "$RESPONSE" | tail -1)
  BODY=$(echo "$RESPONSE" | sed '$d')

  if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 300 ]; then
    echo "[$HTTP_CODE] $method $path"
    echo "$BODY" | head -3
    return 0
  else
    echo "[$HTTP_CODE] $method $path FAILED"
    echo "$BODY" | head -5
    return 1
  fi
}

# =============================================================================
# STEP 0: Pre-flight
# =============================================================================
log_step "Step 0: Pre-flight Checks"

if [ "$DRY_RUN" = true ]; then
  log_warn "DRY RUN: No API calls will be made."
fi

if [ ! -f "$PROSPECT_CSV" ]; then
  log_error "Prospect CSV not found: $PROSPECT_CSV"
  log_error "Run from the scripts/ directory or set PROSPECT_CSV manually."
  exit 1
fi

TIER_A_COUNT=$(tail -n +2 "$PROSPECT_CSV" | grep -c ",A," 2>/dev/null || echo 0)
TIER_B_COUNT=$(tail -n +2 "$PROSPECT_CSV" | grep -c ",B," 2>/dev/null || echo 0)
TIER_C_COUNT=$(tail -n +2 "$PROSPECT_CSV" | grep -c ",C," 2>/dev/null || echo 0)
TOTAL=$((TIER_A_COUNT + TIER_B_COUNT + TIER_C_COUNT))

log_info "Prospects: $TOTAL total (Tier A: $TIER_A_COUNT, Tier B: $TIER_B_COUNT, Tier C: $TIER_C_COUNT)"
log_info "CSV: $PROSPECT_CSV"

if [ "$DRY_RUN" = false ]; then
  echo -n "Testing Mautic API... "
  if curl -s -o /dev/null -w "%{http_code}" \
    -u "${MAUTIC_API_USER}:${MAUTIC_API_PASSWORD}" \
    "${MAUTIC_URL}/api/contacts?limit=1" 2>/dev/null | grep -q "200"; then
    echo "OK"
  else
    log_error "Cannot authenticate with Mautic API."
    log_error "Is the infra stack running? (make -C infra up)"
    log_error "Are credentials correct?"
    exit 1
  fi
fi

# =============================================================================
# STEP 1: Import Prospects into Mautic
# =============================================================================
log_step "Step 1: Import HealthTech Prospects"

IMPORTED=0; FAILED=0
tail -n +2 "$PROSPECT_CSV" | while IFS=',' read -r email firstname lastname company industry city tier verified website linkedin group; do
  email=$(echo "$email" | tr -d '"')
  firstname=$(echo "$firstname" | tr -d '"')
  lastname=$(echo "$lastname" | tr -d '"')
  company=$(echo "$company" | tr -d '"')
  industry=$(echo "$industry" | tr -d '"')
  city=$(echo "$city" | tr -d '"')
  tier=$(echo "$tier" | tr -d '"')
  website=$(echo "$website" | tr -d '"')
  group=$(echo "$group" | tr -d '"')

  [ -z "$email" ] && continue

  TAGS="[\"healthtech\", \"tier_${tier}\", \"${group}\", \"clo9_discovery\"]"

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

  [ "$DRY_RUN" = true ] && { echo "[DRY RUN] Import: $email ($company) | Tier $tier | $group"; continue; }

  if mautic_api "POST" "contacts/new" "$PAYLOAD" > /dev/null 2>&1; then
    echo "OK  $email ($company) -> tier_${tier} / ${group}"
    IMPORTED=$((IMPORTED + 1))
  else
    echo "FAIL $email"
    FAILED=$((FAILED + 1))
  fi
done

log_info "Import: $IMPORTED OK, $FAILED failed"

# =============================================================================
# STEP 2: Create Segments
# =============================================================================
log_step "Step 2: Create HealthTech Discovery Segments"

if [ "$DRY_RUN" = false ]; then
  log_info "Creating segment: HealthTech Discovery - All"
  mautic_api "POST" "segments/new" '{
    "name": "HealthTech Discovery - All Prospects",
    "alias": "healthtech_all",
    "description": "HealthTech/clinic/lab/software targets for CLO-9 discovery calls",
    "isPublished": true,
    "filters": [{"glue": "and", "field": "tags", "type": "tags", "operator": "in", "filter": "clo9_discovery"}]
  }' 2>/dev/null || true

  log_info "Creating segment: HealthTech Discovery - Template A"
  mautic_api "POST" "segments/new" '{
    "name": "HealthTech Discovery - Template A",
    "alias": "healthtech_template_a",
    "description": "Template A recipients (problem-aware)",
    "isPublished": true,
    "filters": [{"glue": "and", "field": "tags", "type": "tags", "operator": "in", "filter": "template_a"}]
  }' 2>/dev/null || true

  log_info "Creating segment: HealthTech Discovery - Template B"
  mautic_api "POST" "segments/new" '{
    "name": "HealthTech Discovery - Template B",
    "alias": "healthtech_template_b",
    "description": "Template B recipients (outcome-focused)",
    "isPublished": true,
    "filters": [{"glue": "and", "field": "tags", "type": "tags", "operator": "in", "filter": "template_b"}]
  }' 2>/dev/null || true
fi

echo "[DRY RUN] Would create 3 segments: healthtech_all, healthtech_template_a, healthtech_template_b"

# =============================================================================
# STEP 3: Create Email Templates
# =============================================================================
log_step "Step 3: Create HealthTech Discovery Email Templates"

TEMPLATE_A_HTML='<p>Hi {contactfield=firstname},</p><p>I am working on CloudUp, a Bluespace initiative exploring managed local-cloud readiness for Nigerian businesses that handle sensitive health, clinic, lab, pharmacy, or hospital-adjacent workflows.</p><p>We are not selling a compliance certification. We are trying to understand what teams like yours actually need to see around hosting location, backups, support, access controls, migration, and procurement evidence before trusting a cloud or hosting partner.</p><p>Would you be open to a 20-minute discovery call? I would ask about your current hosting setup, who asks you for proof, what would trigger a migration or managed-support decision, and whether a paid readiness assessment would be useful.</p><p>We can keep notes anonymized.</p><p>Best,<br/>CloudUp team</p><p><small><a href="{unsubscribe_url}">Unsubscribe</a> | Bluespace Marketing and Technologies LTD | bluespace.ng</small></p>'

TEMPLATE_B_HTML='<p>Hi {contactfield=firstname},</p><p>I am reaching out from CloudUp, a Bluespace initiative. We are exploring what it would take for Nigerian health-data businesses to trust a local managed-cloud partner for hosting, backup, support, and procurement evidence.</p><p>Your team at {contactfield=company} handles sensitive health or clinic data. We want to learn what would make a local partner credible enough for your needs.</p><p>Would you be open to a 20-minute discovery call? We will ask about your hosting setup, who asks for proof, what would trigger a switch, and whether a paid assessment would be valuable.</p><p>Notes stay anonymized.</p><p>Best,<br/>CloudUp team</p><p><small><a href="{unsubscribe_url}">Unsubscribe</a> | Bluespace Marketing and Technologies LTD | bluespace.ng</small></p>'

if [ "$DRY_RUN" = false ]; then
  log_info "Creating Template A (Problem-Aware)..."
  mautic_api "POST" "emails/new" "{
    \"name\": \"HealthTech Discovery - Template A (Problem-Aware)\",
    \"subject\": \"Quick input on health-data hosting readiness in Nigeria\",
    \"customHtml\": \"$TEMPLATE_A_HTML\",
    \"emailType\": \"template\",
    \"isPublished\": true,
    \"language\": \"en\"
  }" 2>/dev/null || true

  log_info "Creating Template B (Outcome-Focused)..."
  mautic_api "POST" "emails/new" "{
    \"name\": \"HealthTech Discovery - Template B (Outcome-Focused)\",
    \"subject\": \"{contactfield=company} hosting and data protection — what do you need?\",
    \"customHtml\": \"$TEMPLATE_B_HTML\",
    \"emailType\": \"template\",
    \"isPublished\": true,
    \"language\": \"en\"
  }" 2>/dev/null || true
fi

echo "[DRY RUN] Would create 2 email templates (A and B)"

# =============================================================================
# SUMMARY
# =============================================================================
log_step "Summary"

echo ""
echo "=== HealthTech Discovery Outreach ==="
echo "Prospects:      $TOTAL total (Tier A: $TIER_A_COUNT to contact first)"
echo "CSV:            $PROSPECT_CSV"
echo "Segments:       3 (all, template_a, template_b)"
echo "Email templates: 2 (A: problem-aware, B: outcome-focused)"
echo ""
echo "=== Next Steps (after import) ==="
echo "1. Open Mautic UI at $MAUTIC_URL"
echo "2. Verify contacts imported in Contacts section"
echo "3. Verify segments populated in Segments section"
echo "4. Create campaign:"
echo "   - Name: 'HealthTech Discovery Wave 1'"
echo "   - Add contacts from 'HealthTech Discovery - Template A'"
echo "   - Send Email action -> Template A"
echo "   - Wait 4 days -> Send Follow-up 1"
echo "   - Wait 6 days -> Send Final Email"
echo "   - Repeat for Template B segment"
echo "5. Launch campaign"
echo ""
echo "=== Follow-up Schedule ==="
echo "  Day 0: Initial email (Template A or B)"
echo "  Day 4: Follow-up 1 to non-openers"
echo "  Day 10: Final email to remaining non-responders"
echo ""
echo "=== Contact Info Sources ==="
echo "  Verified public contact emails are used where available."
echo "  For contacts without public email (noted in prospect list),"
echo "  use LinkedIn outreach or manual website contact form."
echo ""
echo "=== Call Tracking ==="
echo "  When a prospect replies and books:"
echo "  - Log the call in CLO-5 Discovery Summary call tracker"
echo "  - Run the capture template from the prospect list document"
echo "  - Add anonymized notes back to the discovery summary"
echo ""

if [ "$DRY_RUN" = true ]; then
  log_info "DRY RUN COMPLETE. Remove --dry-run to execute."
else
  log_info "Campaign setup complete. Launch via Mautic UI."
fi
