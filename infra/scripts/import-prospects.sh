#!/usr/bin/env bash
set -euo pipefail

# Prospect Import Script for Mautic
# Imports prospects from CSV into Mautic with A/B segmentation
#
# Usage: ./import-prospects.sh <csv_file> <mautic_url> <api_user> <api_password>
#
# CSV format: email,first_name,last_name,company,industry,city,tier,website

CSV_FILE="${1:-}"
MAUTIC_URL="${2:-http://localhost:8081}"
API_USER="${3:-}"
API_PASSWORD="${4:-}"

if [ -z "$CSV_FILE" ]; then
  echo "Usage: $0 <csv_file> [mautic_url] [api_user] [api_password]"
  echo ""
  echo "CSV format: email,first_name,last_name,company,industry,city,tier,website"
  echo "Tier values: A, B, C"
  exit 1
fi

if [ ! -f "$CSV_FILE" ]; then
  echo "ERROR: File not found: $CSV_FILE"
  exit 1
fi

echo "=== Mautic Prospect Import ==="
echo "File: $CSV_FILE"
echo "Mautic URL: $MAUTIC_URL"
echo ""

# Count prospects by tier
TIER_A=0
TIER_B=0
TIER_C=0
TOTAL=0
IMPORTED=0
SKIPPED=0

# Read CSV (skip header)
tail -n +2 "$CSV_FILE" | while IFS=',' read -r email first_name last_name company industry city tier website; do # skylos: ignore[SKY-D215] CSV_FILE is an explicit operator CLI argument
  TOTAL=$((TOTAL + 1))

  # Skip empty emails
  if [ -z "$email" ]; then
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  # Determine A/B test group for Tier A
  ab_group=""
  if [ "$tier" = "A" ]; then
    TIER_A=$((TIER_A + 1))
    # Alternate between A and B for A/B test
    if [ $((TIER_A % 2)) -eq 1 ]; then
      ab_group="template_a"
    else
      ab_group="template_b"
    fi
  elif [ "$tier" = "B" ]; then
    TIER_B=$((TIER_B + 1))
    ab_group="nurture"
  else
    TIER_C=$((TIER_C + 1))
    ab_group="nurture"
  fi

  # Import to Mautic via API
  RESPONSE=$(curl -s -w "\n%{http_code}" \
    -u "${API_USER}:${API_PASSWORD}" \
    -X POST "${MAUTIC_URL}/api/contacts/new" \
    -H "Content-Type: application/json" \
    -d "{
      \"email\": \"${email}\",
      \"firstname\": \"${first_name}\",
      \"lastname\": \"${last_name}\",
      \"company\": \"${company}\",
      \"industry\": \"${industry}\",
      \"city\": \"${city}\",
      \"website\": \"${website}\",
      \"tags\": [\"cold_outreach\", \"tier_${tier}\", \"${ab_group}\"]
    }" 2>/dev/null || echo "0\n000")

  HTTP_CODE=$(echo "$RESPONSE" | tail -1)
  BODY=$(echo "$RESPONSE" | sed '$d')

  if [ "$HTTP_CODE" = "200" ] || [ "$HTTP_CODE" = "201" ]; then
    IMPORTED=$((IMPORTED + 1))
    echo "[OK]    ${email} (Tier ${tier}, Group: ${ab_group})"
  else
    SKIPPED=$((SKIPPED + 1))
    echo "[FAIL]  ${email} - HTTP ${HTTP_CODE}"
  fi
done

echo ""
echo "=== Import Summary ==="
echo "Total processed: ${TOTAL}"
echo "Imported: ${IMPORTED}"
echo "Skipped: ${SKIPPED}"
echo ""
echo "Tier breakdown:"
echo "  Tier A: ${TIER_A} (A/B test group)"
echo "  Tier B: ${TIER_B} (nurture group)"
echo "  Tier C: ${TIER_C} (nurture group)"
