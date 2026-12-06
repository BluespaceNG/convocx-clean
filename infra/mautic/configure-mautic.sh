#!/bin/bash
set -euo pipefail

# ============================================================
# Mautic v5 — Master Configuration Script
# Run this after Mautic container is healthy to configure
# all operational components.
#
# Usage:
#   ./configure-mautic.sh [--mautic-url https://mautic.example.com]
# ============================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MAUTIC_CONTAINER="marketing-mautic"
MAUTIC_BIN="/var/www/html/bin/console"

# ============================================================
# Helper: run command inside Mautic container
# ============================================================
mautic_exec() {
    docker exec -u www-data "$MAUTIC_CONTAINER" "$@"
}

console_exec() {
    docker exec -u www-data "$MAUTIC_CONTAINER" "$MAUTIC_BIN" "$@"
}

# ============================================================
# 1. Verify Mautic is running
# ============================================================
echo "=== Step 1: Verifying Mautic container ==="
if ! docker ps --format '{{.Names}}' | grep -q "^${MAUTIC_CONTAINER}$"; then
    echo "ERROR: Mautic container '$MAUTIC_CONTAINER' is not running."
    echo "Start the stack first: docker compose up -d mautic"
    exit 1
fi

echo "Waiting for Mautic to be healthy..."
for i in $(seq 1 30); do
    if docker exec "$MAUTIC_CONTAINER" curl -sf http://localhost/ > /dev/null 2>&1; then
        echo "Mautic is responding."
        break
    fi
    if [ "$i" -eq 30 ]; then
        echo "ERROR: Mautic did not become healthy within timeout."
        exit 1
    fi
    sleep 5
done

# ============================================================
# 2. Configure cron jobs
# ============================================================
echo ""
echo "=== Step 2: Configuring cron jobs ==="
docker cp "$SCRIPT_DIR/configure-cron-jobs.sh" "$MAUTIC_CONTAINER:/tmp/configure-cron-jobs.sh"
docker exec "$MAUTIC_CONTAINER" bash /tmp/configure-cron-jobs.sh
docker exec "$MAUTIC_CONTAINER" rm /tmp/configure-cron-jobs.sh

# Restart cron daemon to pick up new crontab
docker exec "$MAUTIC_CONTAINER" service cron restart 2>/dev/null || \
    docker exec "$MAUTIC_CONTAINER" /etc/init.d/cron restart 2>/dev/null || true

# ============================================================
# 3. Enable tracking settings via CLI
# ============================================================
echo ""
echo "=== Step 3: Enabling tracking settings ==="

console_exec mautic:config:set track_contact_tracking true 2>/dev/null || echo "  track_contact_tracking: set via UI if CLI unavailable"
console_exec mautic:config:set track_contact_ip_addresses true 2>/dev/null || echo "  track_contact_ip_addresses: set via UI if CLI unavailable"
console_exec mautic:config:set do_not_track_ips "127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16" 2>/dev/null || echo "  do_not_track_ips: set via UI if CLI unavailable"

echo "Tracking settings configured."

# ============================================================
# 4. Configure IP lookup (MaxMind GeoLite2)
# ============================================================
echo ""
echo "=== Step 4: Configuring IP lookup ==="
if [ -n "${MAUTIC_IP_LOOKUP_MAXMIND_LICENSE_KEY:-}" ]; then
    docker cp "$SCRIPT_DIR/configure-ip-lookup.sh" "$MAUTIC_CONTAINER:/tmp/configure-ip-lookup.sh"
    docker exec "$MAUTIC_CONTAINER" bash /tmp/configure-ip-lookup.sh "$MAUTIC_IP_LOOKUP_MAXMIND_LICENSE_KEY"
    docker exec "$MAUTIC_CONTAINER" rm /tmp/configure-ip-lookup.sh
else
    echo "  SKIPPED: Set MAUTIC_IP_LOOKUP_MAXMIND_LICENSE_KEY to enable."
    echo "  Get a free key at: https://www.maxmind.com/en/geolite2/signup"
fi

# ============================================================
# 5. Clear cache and verify
# ============================================================
echo ""
echo "=== Step 5: Clearing cache ==="
console_exec cache:clear --no-warmup 2>/dev/null || echo "  Cache clear skipped (non-critical)"

# ============================================================
# 6. Verification
# ============================================================
echo ""
echo "=== Verification ==="
echo ""
echo "Cron jobs installed:"
docker exec "$MAUTIC_CONTAINER" cat /etc/cron.d/mautic 2>/dev/null | grep -c "www-data" || echo "  0 jobs found"
echo ""
echo "Log directory:"
docker exec "$MAUTIC_CONTAINER" ls -la /var/log/mautic/ 2>/dev/null || echo "  Log dir not yet created (will be created on first cron run)"
echo ""
echo "=== Configuration Complete ==="
echo ""
echo "Next steps:"
echo "  1. Copy tracking pixel snippet from tracking-pixel.html to your website"
echo "  2. Add hidden UTM fields to your Mautic forms"
echo "  3. Verify tracking by visiting a tracked page and checking Mautic contacts"
echo "  4. Configure Google Analytics integration in Mautic UI:"
echo "     Settings → Configuration → Analytics → Google Analytics"
echo ""
echo "Verification commands:"
echo "  # Check cron is running:"
echo "  docker exec $MAUTIC_CONTAINER service cron status"
echo ""
echo "  # Check cron logs after first run:"
echo "  docker exec $MAUTIC_CONTAINER cat /var/log/mautic/segments.log"
echo "  docker exec $MAUTIC_CONTAINER cat /var/log/mautic/campaigns-trigger.log"
echo ""
echo "  # Test tracking pixel (replace with your domain):"
echo "  curl -I https://YOUR_MAUTIC_DOMAIN/mtc.js"
