#!/bin/bash
set -euo pipefail

# ============================================================
# Install Mautic systemd timers on a bare-metal/VM host
# Run as root on the Mautic server.
# ============================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SYSTEMD_DIR="/etc/systemd/system"
LOG_DIR="/var/log/mautic"

mkdir -p "$LOG_DIR"
chown www-data:www-data "$LOG_DIR"

echo "Installing Mautic systemd units..."

for f in "$SCRIPT_DIR"/*.service "$SCRIPT_DIR"/*.timer; do
    [ -f "$f" ] || continue
    cp "$f" "$SYSTEMD_DIR/"
    echo "  Installed: $(basename "$f")"
done

systemctl daemon-reload

for timer in "$SCRIPT_DIR"/*.timer; do
    [ -f "$timer" ] || continue
    name=$(basename "$timer")
    systemctl enable "$name" # skylos: ignore[SKY-D339] installer enables Mautic timers
    systemctl start "$name"
    echo "  Enabled: $name"
done

echo ""
echo "All timers active. Verify with:"
echo "  systemctl list-timers --all | grep mautic"
