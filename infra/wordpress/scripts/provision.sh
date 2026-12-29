#!/bin/bash
# ============================================
# VPS Provisioning Script
# ============================================
# Run on a fresh Ubuntu 22.04/24.04 VPS to set up
# the base infrastructure for WordPress hosting.
#
# Usage: sudo bash provision.sh
# ============================================

set -euo pipefail

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

# Check root
if [ "$EUID" -ne 0 ]; then
    log_error "This script must be run as root (use sudo)"
    exit 1
fi

log_info "Starting VPS provisioning for WordPress hosting..."

# ============================================
# 1. System Update
# ============================================
log_info "Updating system packages..."
apt-get update
apt-get upgrade -y
apt-get install -y \
    apt-transport-https \
    ca-certificates \
    curl \
    gnupg \
    lsb-release \
    ufw \
    fail2ban \
    htop \
    git \
    jq \
    unzip \
    zip \
    rsync \
    cron

# ============================================
# 2. SSH Hardening
# ============================================
log_info "Hardening SSH configuration..."
SSH_CONFIG="/etc/ssh/sshd_config"

# Only apply if not already configured
if ! grep -q "^PasswordAuthentication no" "$SSH_CONFIG" 2>/dev/null; then
    sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' "$SSH_CONFIG"
    sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin prohibit-password/' "$SSH_CONFIG"
    sed -i 's/^#\?X11Forwarding.*/X11Forwarding no/' "$SSH_CONFIG"
    systemctl reload sshd
    log_info "SSH hardened: password auth disabled, root login restricted to keys"
else
    log_info "SSH already hardened"
fi

# ============================================
# 3. Firewall (UFW)
# ============================================
log_info "Configuring firewall..."
ufw default deny incoming
ufw default allow outgoing
ufw allow ssh
ufw allow http
ufw allow https
ufw --force enable
log_info "Firewall enabled: only SSH (22), HTTP (80), HTTPS (443) allowed"

# ============================================
# 4. fail2ban
# ============================================
log_info "Configuring fail2ban..."
cat > /etc/fail2ban/jail.local << 'EOF'
[DEFAULT]
bantime = 3600
findtime = 600
maxretry = 5
banaction = ufw

[sshd]
enabled = true
port = ssh
filter = sshd
logpath = /var/log/auth.log
maxretry = 3
bantime = 7200
EOF

systemctl enable fail2ban # skylos: ignore[SKY-D339] provisioner enables fail2ban
systemctl restart fail2ban # skylos: ignore[SKY-D339] provisioner starts fail2ban
log_info "fail2ban configured for SSH protection"

# ============================================
# 5. Docker Installation
# ============================================
log_info "Installing Docker..."
if ! command -v docker &>/dev/null; then
    curl -fsSL https://get.docker.com | sh # skylos: ignore[SKY-D328] official Docker install script fetched over HTTPS
    systemctl enable docker # skylos: ignore[SKY-D339] provisioner enables Docker
    systemctl start docker # skylos: ignore[SKY-D339] provisioner starts Docker
    log_info "Docker installed and started"
else
    log_info "Docker already installed: $(docker --version)"
fi

# Docker Compose
if ! command -v docker-compose &>/dev/null && ! docker compose version &>/dev/null; then
    DOCKER_CONFIG=/usr/local/lib/docker/cli-plugins
    mkdir -p $DOCKER_CONFIG
    curl -SL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-$(uname -m)" -o $DOCKER_CONFIG/docker-compose
    chmod +x $DOCKER_CONFIG/docker-compose
    log_info "Docker Compose installed"
else
    log_info "Docker Compose already installed"
fi

# ============================================
# 6. Swap (if needed)
# ============================================
if [ "$(free -m | awk '/^Mem:/{print $2}')" -lt 4096 ]; then
    log_info "Setting up 2GB swap (RAM < 4GB)..."
    if [ ! -f /swapfile ]; then
        fallocate -l 2G /swapfile
        chmod 600 /swapfile
        mkswap /swapfile
        swapon /swapfile
        echo '/swapfile none swap sw 0 0' >> /etc/fstab
        log_info "Swap enabled"
    else
        log_info "Swap already configured"
    fi
fi

# ============================================
# 7. Log Rotation
# ============================================
log_info "Configuring log rotation..."
cat > /etc/logrotate.d/docker-containers << 'EOF'
/var/lib/docker/containers/*/*.log {
    daily
    rotate 7
    compress
    delaycompress
    missingok
    copytruncate
    size 50M
}
EOF

# ============================================
# 8. Automatic Security Updates
# ============================================
log_info "Enabling automatic security updates..."
apt-get install -y unattended-upgrades
cat > /etc/apt/apt.conf.d/50unattended-upgrades << 'EOF'
Unattended-Upgrade::Allowed-Origins {
    "${distro_id}:${distro_codename}";
    "${distro_id}:${distro_codename}-security";
    "${distro_id}ESMApps:${distro_codename}-apps-security";
    "${distro_id}ESM:${distro_codename}-infra-security";
};
Unattended-Upgrade::Automatic-Reboot "false";
EOF

# ============================================
# 9. Create Application User
# ============================================
log_info "Creating application user..."
if ! id -u app &>/dev/null; then
    useradd -m -s /bin/bash app
    usermod -aG docker app
    log_info "User 'app' created and added to docker group"
else
    log_info "User 'app' already exists"
fi

# ============================================
# Summary
# ============================================
echo ""
log_info "============================================"
log_info "VPS Provisioning Complete!"
log_info "============================================"
echo ""
log_info "Next steps:"
echo "  1. Copy your SSH public key to the VPS"
echo "  2. Clone the project repository to /home/app/"
echo "  3. Copy .env.example to .env and fill in values"
echo "  4. Run: bash scripts/deploy.sh"
echo ""
log_info "Security summary:"
echo "  - SSH: key-only authentication"
echo "  - Firewall: UFW (22, 80, 443 only)"
echo "  - fail2ban: SSH brute-force protection"
echo "  - Auto security updates: enabled"
echo "  - Docker: installed and running"
echo ""
