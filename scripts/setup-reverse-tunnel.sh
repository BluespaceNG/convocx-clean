#!/usr/bin/env bash
# ================================================
# ConvoCX — Reverse SSH Tunnel Setup (systemd)
# ================================================
# Installs and enables a systemd service that maintains
# a persistent reverse SSH tunnel from the ConvoCX CT
# to the PVE host. This allows GitHub Actions CI/CD
# to SSH into the CT from outside the LAN.
#
# Prerequisites:
#   - Root SSH key at /root/.ssh/id_ed25519 must be
#     authorized on the PVE host (65.109.86.228)
#   - iptables REDIRECT rules on PVE host must forward
#     the tunnel port to the tunnel listener
#
# Usage: sudo bash setup-reverse-tunnel.sh [port]
#   Default port: 2201 (staging)
#   Use port 2202 for production CT
# ================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
log_info()  { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

PORT="${1:-2201}"
SERVICE_NAME="convox-tunnel"
SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
PVE_HOST="65.109.86.228"
PVE_USER="root"
SSH_KEY="/root/.ssh/id_ed25519"

if [ "$EUID" -ne 0 ]; then
    log_error "This script must be run as root (use sudo)"
fi

log_info "Setting up reverse SSH tunnel to ${PVE_HOST}:${PORT}"

if [ ! -f "$SSH_KEY" ]; then
    log_error "SSH key not found at ${SSH_KEY}. Generate one and add it to ${PVE_USER}@${PVE_HOST}:~/.ssh/authorized_keys"
fi

log_info "Testing SSH connection to PVE host..."
if ! ssh -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -o BatchMode=yes \
    -i "$SSH_KEY" -p 22 "${PVE_USER}@${PVE_HOST}" "echo PVE_OK" 2>/dev/null; then
    log_error "Cannot SSH to ${PVE_USER}@${PVE_HOST}. Check key authorization."
fi
log_info "SSH connection to PVE host verified."

log_info "Installing systemd service..."
cat > "$SERVICE_FILE" << SERVICEEOF
[Unit]
Description=ConvoCX Reverse SSH Tunnel to PVE Host
After=network-online.target sshd.service
Wants=network-online.target
Documentation=https://github.com/BluespaceNG/ConvoCX

[Service]
Type=simple
User=root
ExecStart=/usr/bin/ssh \\
  -o StrictHostKeyChecking=accept-new \\
  -o ServerAliveInterval=30 \\
  -o ServerAliveCountMax=3 \\
  -o ExitOnForwardFailure=yes \\
  -o TCPKeepAlive=yes \\
  -N -R 0.0.0.0:${PORT}:localhost:22 \\
  -i ${SSH_KEY} \\
  ${PVE_USER}@${PVE_HOST}

Restart=always
RestartSec=10

StandardOutput=journal
StandardError=journal
SyslogIdentifier=${SERVICE_NAME}

[Install]
WantedBy=multi-user.target
SERVICEEOF

log_info "Service file written to ${SERVICE_FILE}"

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}" # skylos: ignore[SKY-D339] setup script enables reverse tunnel service

log_info "Stopping any manual tunnel processes on port ${PORT}..."
# Kill existing manual ssh -R processes to avoid port conflicts
pkill -f "ssh.*-R.*${PORT}:localhost:22" 2>/dev/null || true
sleep 2

log_info "Starting tunnel service..."
systemctl restart "${SERVICE_NAME}"

sleep 2

log_info "Verifying service status..."
systemctl status "${SERVICE_NAME}" --no-pager || log_warn "Service check failed (may need investigation)"

log_info "Verifying tunnel is listening on PVE host..."
if ssh -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -o BatchMode=yes \
    -i "$SSH_KEY" -p 22 "${PVE_USER}@${PVE_HOST}" \
    "ss -tlnp 'sport = :${PORT}' | grep -q LISTEN && echo TUNNEL_LISTENING" 2>/dev/null; then
    log_info "Tunnel verified — port ${PORT} is listening on ${PVE_HOST}"
else
    log_warn "Could not verify tunnel on PVE host port ${PORT}. Check with: ss -tlnp 'sport = :${PORT}' on ${PVE_HOST}"
fi

echo ""
log_info "============================================"
log_info "Reverse SSH tunnel installed — port ${PORT}"
log_info "============================================"
echo ""
echo "Commands:"
echo "  systemctl status ${SERVICE_NAME}"
echo "  journalctl -u ${SERVICE_NAME} -f"
echo "  systemctl restart ${SERVICE_NAME}"
echo ""
echo "Verify from external host:"
echo "  ssh -p ${PORT} convox@${PVE_HOST} 'docker ps'"
echo ""
