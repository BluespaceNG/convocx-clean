#!/bin/bash
# ============================================
# ConvoCX PVE CT Setup Script
# ============================================
# Run on a fresh Ubuntu/PVE LXC container to harden
# and install Docker for ConvoCX deployment.
#
# Usage: sudo bash setup-ct.sh [staging|production]
# ============================================

set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
export APT_LISTCHANGES_FRONTEND=none
export NEEDRESTART_MODE=a
DPKG_OPTS="-o Dpkg::Options::=--force-confold -o Dpkg::Options::=--force-confdef"
APT_OPTS="-y -qq $DPKG_OPTS"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info()  { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

ENV="${1:-production}"

if [ "$EUID" -ne 0 ]; then
    log_error "This script must be run as root (use sudo)"
fi

if [ "$ENV" != "staging" ] && [ "$ENV" != "production" ]; then
    log_error "Usage: sudo bash setup-ct.sh [staging|production]"
fi

log_info "Setting up ConvoCX CT for ${ENV}..."

# ============================================
# 1. System Update & Base Packages
# ============================================
log_info "Updating system packages..."
apt-get update -qq
apt-get upgrade $APT_OPTS
apt-get install $APT_OPTS \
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
    rsync \
    cron \
    unattended-upgrades

# ============================================
# 2. SSH Hardening
# ============================================
log_info "Hardening SSH configuration..."
SSH_CONFIG="/etc/ssh/sshd_config"

if ! grep -q "^PasswordAuthentication no" "$SSH_CONFIG" 2>/dev/null; then
    sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' "$SSH_CONFIG"
    sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin prohibit-password/' "$SSH_CONFIG"
    sed -i 's/^#\?X11Forwarding.*/X11Forwarding no/' "$SSH_CONFIG"
    sed -i 's/^#\?ClientAliveInterval.*/ClientAliveInterval 300/' "$SSH_CONFIG"
    sed -i 's/^#\?ClientAliveCountMax.*/ClientAliveCountMax 2/' "$SSH_CONFIG"
    systemctl reload sshd
    log_info "SSH hardened: key-only auth, root restricted, keepalive enabled"
else
    log_info "SSH already hardened"
fi

# ============================================
# 3. Firewall (UFW)
# ============================================
log_info "Configuring UFW firewall..."
ufw default deny incoming
ufw default allow outgoing
ufw allow ssh
ufw allow http
ufw allow https
ufw --force enable
log_info "UFW enabled: ports 22, 80, 443"

# ============================================
# 4. fail2ban
# ============================================
log_info "Configuring fail2ban..."
cat > /etc/fail2ban/jail.local << 'F2BEOF'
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
F2BEOF

systemctl enable fail2ban # skylos: ignore[SKY-D339] setup script enables fail2ban
systemctl restart fail2ban # skylos: ignore[SKY-D339] setup script starts fail2ban
log_info "fail2ban configured"

# ============================================
# 5. Docker Installation
# ============================================
log_info "Installing Docker Engine..."
if ! command -v docker &>/dev/null; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
    chmod a+r /etc/apt/keyrings/docker.gpg
    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
      https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
      > /etc/apt/sources.list.d/docker.list
    apt-get update -qq
    apt-get install $APT_OPTS docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    systemctl enable docker # skylos: ignore[SKY-D339] setup script enables Docker
    systemctl start docker # skylos: ignore[SKY-D339] setup script starts Docker
    log_info "Docker $(docker --version) installed"
else
    log_info "Docker already installed: $(docker --version)"
fi

# ============================================
# 6. Docker Daemon Tuning + LXC AppArmor Workaround
# ============================================
log_info "Configuring Docker daemon..."
mkdir -p /etc/docker

# Check if running inside LXC (AppArmor profiles can't be loaded)
IS_LXC="false"
if [ -f /proc/self/cgroup ] && grep -q "lxc" /proc/1/cgroup 2>/dev/null; then
    IS_LXC="true"
elif [ -f /sys/hypervisor/uuid ] && grep -q "LXC" /proc/1/environ 2>/dev/null; then
    IS_LXC="true"
elif grep -q "container=lxc" /proc/1/environ 2>/dev/null; then
    IS_LXC="true"
fi

if [ "$IS_LXC" = "true" ]; then
    log_warn "LXC detected — AppArmor profiles cannot be loaded. Installing runc wrapper..."
    
    # Create runc wrapper that strips AppArmor from OCI config
    cat > /usr/local/bin/runc-no-apparmor << 'RUNCWRAP'
#!/usr/bin/env python3
"""Wrapper around runc that strips AppArmor from OCI config to work in LXC."""
import os, sys, json, subprocess

REAL_RUNC = "/usr/bin/runc"

args = sys.argv[1:]

for i, arg in enumerate(args):
    next_idx = i + 1
    bundle = None
    if arg == "--bundle" and next_idx < len(args):
        bundle = args[next_idx]
    elif arg.startswith("--bundle="):
        bundle = arg.split("=", 1)[1]
    if bundle and "create" in args:
        config_path = os.path.join(bundle, "config.json")
        try:
            with open(config_path, "r") as f:
                config = json.load(f)
            modified = False
            for section in ("linux", "process"):
                if section in config and "apparmorProfile" in config[section]:
                    del config[section]["apparmorProfile"]
                    modified = True
            if modified:
                with open(config_path, "w") as f:
                    json.dump(config, f)
        except Exception:
            pass
        break

result = subprocess.run([REAL_RUNC] + args)
sys.exit(result.returncode)
RUNCWRAP
    chmod +x /usr/local/bin/runc-no-apparmor

    cat > /etc/docker/daemon.json << 'DOCKEREOF'
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  },
  "metrics-addr": "0.0.0.0:9323",
  "default-ulimits": {
    "nofile": {
      "Name": "nofile",
      "Hard": 64000,
      "Soft": 64000
    }
  },
  "default-runtime": "runc-no-apparmor",
  "runtimes": {
    "runc-no-apparmor": {
      "path": "/usr/local/bin/runc-no-apparmor"
    }
  }
}
DOCKEREOF
else
    cat > /etc/docker/daemon.json << 'DOCKEREOF'
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  },
  "metrics-addr": "0.0.0.0:9323",
  "default-ulimits": {
    "nofile": {
      "Name": "nofile",
      "Hard": 64000,
      "Soft": 64000
    }
  }
}
DOCKEREOF
fi

systemctl restart docker
log_info "Docker daemon configured with log rotation, ulimits, and metrics"

# ============================================
# 7. Create convox User
# ============================================
log_info "Creating convox user..."
if ! id -u convox &>/dev/null; then
    useradd -m -s /bin/bash convox
    usermod -aG docker convox
    log_info "User 'convox' created and added to docker group"
else
    log_info "User 'convox' already exists"
    if ! groups convox | grep -q docker; then
        usermod -aG docker convox
        log_info "Added convox to docker group"
    fi
fi

# ============================================
# 8. Create App Directory
# ============================================
log_info "Creating application directory..."
mkdir -p /opt/convox
chown convox:convox /opt/convox
log_info "/opt/convox created"

# ============================================
# 9. Log Rotation for Docker containers
# ============================================
log_info "Configuring log rotation..."
cat > /etc/logrotate.d/docker-containers << 'LOGROTEOF'
/var/lib/docker/containers/*/*.log {
    daily
    rotate 7
    compress
    delaycompress
    missingok
    copytruncate
    size 50M
}
LOGROTEOF

# ============================================
# 10. Automatic Security Updates
# ============================================
log_info "Enabling unattended security updates..."
cat > /etc/apt/apt.conf.d/50unattended-upgrades << 'AUTOEOF'
Unattended-Upgrade::Allowed-Origins {
    "${distro_id}:${distro_codename}";
    "${distro_id}:${distro_codename}-security";
    "${distro_id}ESMApps:${distro_codename}-apps-security";
    "${distro_id}ESM:${distro_codename}-infra-security";
};
Unattended-Upgrade::Automatic-Reboot "false";
AUTOEOF

# ============================================
# 11. Swap (if low memory)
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
# 12. Sysctl Tuning
# ============================================
log_info "Applying sysctl tuning..."
cat > /etc/sysctl.d/99-convocx.conf << 'SYSCTLEOF'
# Increase file descriptors for high-traffic containers
fs.file-max = 65536

# Network tuning for web servers
net.core.somaxconn = 1024
net.ipv4.tcp_fastopen = 3
net.ipv4.tcp_tw_reuse = 1

# Increase inotify watches for dev/staging
fs.inotify.max_user_watches = 524288
SYSCTLEOF
sysctl -p /etc/sysctl.d/99-convocx.conf

# ============================================
# Summary
# ============================================
echo ""
log_info "============================================"
log_info "CT Setup Complete — ${ENV}"
log_info "============================================"
echo ""
log_info "Security:"
echo "  - SSH: key-only authentication"
echo "  - UFW: ports 22, 80, 443 only"
echo "  - fail2ban: SSH brute-force protection"
echo "  - Unattended security updates: enabled"
echo ""
log_info "Docker:"
echo "  - Docker Engine $(docker --version)"
echo "  - Docker Compose $(docker compose version)"
echo "  - Log rotation: 10m/3 files (containers), 50M/7 days (host)"
echo "  - Metrics: exposed on port 9323"
echo ""
log_info "Next steps:"
echo "  1. Copy SSH public key to /home/convox/.ssh/authorized_keys"
echo "  2. Add this host's IP to GitHub secrets as ${ENV^^}_HOST"
echo "  3. Add SSH private key to GitHub secrets as ${ENV^^}_SSH_KEY"
echo "  4. Copy .env.${ENV} to /opt/convox/docker/.env.${ENV}"
echo "  5. Run the deploy workflow or: bash scripts/deploy-convocx.sh ${ENV}"
echo ""
