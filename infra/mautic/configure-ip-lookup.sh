#!/bin/bash
set -euo pipefail

# ============================================================
# Mautic v5 — IP Lookup (MaxMind GeoLite2) Configuration
# Run inside the Mautic container.
#
# Prerequisites:
#   - MaxMind account with license key (free tier available)
#   - Set MAUTIC_IP_LOOKUP_MAXMIND_LICENSE_KEY env var or
#     pass as first argument
# ============================================================

LICENSE_KEY="${1:-${MAUTIC_IP_LOOKUP_MAXMIND_LICENSE_KEY:-}}"

if [ -z "$LICENSE_KEY" ]; then
    echo "ERROR: MaxMind license key required."
    echo "Set MAUTIC_IP_LOOKUP_MAXMIND_LICENSE_KEY or pass as argument."
    echo "Get a free key at: https://www.maxmind.com/en/geolite2/signup"
    exit 1
fi

MAUTIC_BIN="/var/www/html/bin/console"

echo "Configuring MaxMind GeoLite2 IP lookup..."

$MAUTIC_BIN mautic:config:set ip_lookup_service "maxmind_geolite2_country"
$MAUTIC_BIN mautic:config:set ip_lookup_auth "$LICENSE_KEY"

echo "Downloading GeoLite2 database..."
$MAUTIC_BIN mautic:iplookup:download

echo ""
echo "MaxMind GeoLite2 configured successfully."
echo "Database will auto-update weekly via cron job."
echo ""
echo "Verify with:"
echo "  $MAUTIC_BIN mautic:iplookup:download --test"
