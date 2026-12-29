#!/usr/bin/env bash
# ================================================
# ConvoCX — PVE CT Production Setup
# ================================================
# Run this ON the CT as root after the LXC is created.
# Tested on: Debian 12, Ubuntu 22.04 / 24.04
#
# Usage:
#   chmod +x setup-ct.sh
#   ./setup-ct.sh {clone-https-url|copy-path}
#
# Examples:
#   ./setup-ct.sh https://github.com/BluespaceNG/ConvoCX.git
#   ./setup-ct.sh /mnt/pve-shared/convox-repo   (local copy, no git)
# ================================================
set -euo pipefail

# ── Configurable defaults ─────────────────────
CONVOX_HOME="${CONVOX_HOME:-/opt/convox}"
CONVOX_USER="${CONVOX_USER:-convox}"
DOCKER_COMPOSE_VERSION="${DOCKER_COMPOSE_VERSION:-v2.29.2}"
GITHUB_REPO="${1:-https://github.com/BluespaceNG/ConvoCX.git}"
INSTALL_DOCKER="${INSTALL_DOCKER:-1}"
INSTALL_GIT="${INSTALL_GIT:-1}"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BOLD='\033[1m'; NC='\033[0m'
step() { echo -e "\n${BOLD}[${GREEN}+${NC}${BOLD}] $1${NC}"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }

# ── Fail fast on unsupported OS ───────────────
step "Detecting OS..."
if [ -f /etc/os-release ]; then . /etc/os-release; else echo "Cannot detect OS"; exit 1; fi
case "$ID" in
  debian)   PKG_MGR="apt-get" ;;
  ubuntu)   PKG_MGR="apt-get" ;;
  *)        echo -e "${RED}Unsupported OS: $ID${NC}"; exit 1 ;;
esac
echo -e "  ${GREEN}${PRETTY_NAME:-$ID}${NC}"

# ── System update & base packages ─────────────
step "Updating system packages..."
"$PKG_MGR" update -qq

step "Installing base dependencies..."
"$PKG_MGR" install -y -qq ca-certificates curl gnupg lsb-release ufw

# ── Docker ─────────────────────────────────────
if [ "$INSTALL_DOCKER" = "1" ] && ! command -v docker &>/dev/null; then
  step "Installing Docker Engine..."
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/${ID}/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/${ID} $(lsb_release -cs) stable" \
    > /etc/apt/sources.list.d/docker.list
  "$PKG_MGR" update -qq
  "$PKG_MGR" install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable docker --now # skylos: ignore[SKY-D339] installer enables Docker for the ConvoCX stack
  echo -e "  ${GREEN}Docker $(docker --version | cut -d' ' -f3 | tr -d ',')${NC}"
else
  warn "Skipping Docker install (already present or INSTALL_DOCKER=0)"
fi

# ── Docker Compose plugin check ───────────────
if ! docker compose version &>/dev/null; then
  warn "docker compose plugin not found — installing..."
  DOCKER_CONFIG="${DOCKER_CONFIG:-/usr/local/lib/docker/cli-plugins}"
  mkdir -p "$DOCKER_CONFIG"
  curl -fsSL "https://github.com/docker/compose/releases/download/${DOCKER_COMPOSE_VERSION}/docker-compose-linux-$(uname -m)" \
    -o "${DOCKER_CONFIG}/docker-compose"
  chmod +x "${DOCKER_CONFIG}/docker-compose"
fi
echo -e "  ${GREEN}Compose $(docker compose version --short)${NC}"

# ── Firewall ───────────────────────────────────
step "Configuring firewall (SSH only inbound — Cloudflare Tunnel handles public ingress)..."
ufw --force reset >/dev/null
ufw default deny incoming
ufw default allow outgoing
ufw allow ssh
ufw --force enable
echo -e "  ${GREEN}UFW active — SSH only${NC}"

# ── Create service user ────────────────────────
step "Creating service user '${CONVOX_USER}'..."
if ! id -u "$CONVOX_USER" &>/dev/null; then
  useradd -m -s /bin/bash "$CONVOX_USER"
  echo -e "  ${GREEN}Created${NC}"
else
  echo "  Already exists"
fi
usermod -aG docker "$CONVOX_USER"

# ── SSH key setup for CI deploys ──────────────
step "Setting up SSH for CI deploy user..."
mkdir -p "/home/${CONVOX_USER}/.ssh"
touch "/home/${CONVOX_USER}/.ssh/authorized_keys"
chmod 700 "/home/${CONVOX_USER}/.ssh"
chmod 600 "/home/${CONVOX_USER}/.ssh/authorized_keys"
chown -R "${CONVOX_USER}:${CONVOX_USER}" "/home/${CONVOX_USER}/.ssh"
echo "  Add the CI deploy public key to /home/${CONVOX_USER}/.ssh/authorized_keys"
echo "  Then run: ssh-copy-id -i ~/.ssh/deploy_key ${CONVOX_USER}@<ct-ip>"

# ── Directory structure ────────────────────────
step "Creating directory structure at ${CONVOX_HOME}..."
mkdir -p "${CONVOX_HOME}/backups"
mkdir -p "${CONVOX_HOME}/logs"

# ── Source code ────────────────────────────────
step "Fetching source code..."
if [ ! -d "${CONVOX_HOME}/backend" ]; then
  if [[ "$GITHUB_REPO" == https://* || "$GITHUB_REPO" == git@* ]]; then
    if [ "$INSTALL_GIT" = "1" ]; then "$PKG_MGR" install -y -qq git; fi
    git clone --depth 1 "$GITHUB_REPO" /tmp/convox-clone
    # The repo root may contain a convox/ subdirectory
    if [ -d /tmp/convox-clone/convox ]; then
      cp -r /tmp/convox-clone/convox/* "${CONVOX_HOME}/"
    else
      cp -r /tmp/convox-clone/* "${CONVOX_HOME}/"
    fi
    rm -rf /tmp/convox-clone
  else
    # Local copy path (e.g., from PVE bind mount)
    if [ -d "$GITHUB_REPO/convox" ]; then
      cp -r "$GITHUB_REPO/convox/"* "${CONVOX_HOME}/" # skylos: ignore[SKY-D215] GITHUB_REPO is an operator-supplied CLI argument
    else
      cp -r "$GITHUB_REPO/"* "${CONVOX_HOME}/" # skylos: ignore[SKY-D215] GITHUB_REPO is an operator-supplied CLI argument
    fi
  fi
  echo -e "  ${GREEN}Source copied to ${CONVOX_HOME}${NC}"
else
  warn "Source already exists — skipping clone"
fi

# ── Environment file ───────────────────────────
step "Preparing .env..."
if [ ! -f "${CONVOX_HOME}/.env" ]; then
  if [ -f "${CONVOX_HOME}/.env.production.example" ]; then
    cp "${CONVOX_HOME}/.env.production.example" "${CONVOX_HOME}/.env"
    echo -e "  ${GREEN}Created from .env.production.example${NC}"
  else
    warn ".env.production.example not found — create ${CONVOX_HOME}/.env manually"
  fi
else
  warn ".env already exists — preserving"
fi
chown -R "${CONVOX_USER}:${CONVOX_USER}" "${CONVOX_HOME}"
chmod 600 "${CONVOX_HOME}/.env"

# ── Docker log rotation ────────────────────────
step "Configuring Docker container log rotation..."
mkdir -p /etc/docker
if [ ! -f /etc/docker/daemon.json ]; then
  cat > /etc/docker/daemon.json <<'DAEMON'
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "20m",
    "max-file": "5"
  }
}
DAEMON
  systemctl restart docker
  echo -e "  ${GREEN}Docker daemon log rotation set${NC}"
else
  warn "/etc/docker/daemon.json exists — skipping"
fi

# ── Systemd service (auto-start on boot) ──────
step "Creating systemd service for auto-start on boot..."
# skylos: ignore-start SKY-D339 installer writes systemd unit so ConvoCX starts on boot
cat > /etc/systemd/system/convox.service <<SVC
[Unit]
Description=ConvoCX Production Stack
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=${CONVOX_HOME}
ExecStart=/usr/bin/docker compose -f docker/docker-compose.prod.yml up -d --remove-orphans
ExecStop=/usr/bin/docker compose -f docker/docker-compose.prod.yml down
ExecReload=/usr/bin/docker compose -f docker/docker-compose.prod.yml up -d --remove-orphans
StandardOutput=journal
StandardError=journal
User=${CONVOX_USER}
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
SVC
# skylos: ignore-end
systemctl daemon-reload
systemctl enable convox.service # skylos: ignore[SKY-D339] installer enables ConvoCX service
echo -e "  ${GREEN}convox.service enabled (auto-starts on boot)${NC}"

# ── Cron: daily backup (optional) ──────────────
step "Installing daily backup cron..."
# skylos: ignore-start SKY-D339 installer writes daily backup cron
cat > /etc/cron.d/convox-backup <<CRON
# Daily backup at 2am UTC
0 2 * * * ${CONVOX_USER} cd ${CONVOX_HOME} && bash scripts/backup.sh >> ${CONVOX_HOME}/logs/backup.log 2>&1
CRON
# skylos: ignore-end
echo -e "  ${GREEN}/etc/cron.d/convox-backup created${NC}"

# ── Resource check ──────────────────────────────
step "Resource summary..."
CPU=$(nproc)
RAM_MB=$(free -m | awk '/Mem:/ {print $2}')
DISK_GB=$(df -BG / | awk 'NR==2 {print $4}' | tr -d 'G')
echo -e "  vCPU:    ${CPU} cores"
echo -e "  RAM:     ${RAM_MB} MB"
echo -e "  Disk:    ${DISK_GB} GB free"
if [ "$RAM_MB" -lt 8000 ]; then
  warn "RAM below 8 GB — production may be unstable. Recommend 8+ GB."
fi
if [ "$DISK_GB" -lt 30 ]; then
  warn "Free disk below 30 GB — Docker images + data need ~20 GB minimum."
fi

# ── Verify ──────────────────────────────────────
step "Verifying Docker..."
docker info >/dev/null 2>&1 || { echo -e "${RED}Docker daemon not responding${NC}"; exit 1; }
echo -e "  ${GREEN}Docker daemon OK${NC}"

# ── Done ────────────────────────────────────────
echo ""
echo -e "${BOLD}$(printf '=%.0s' {1..60})${NC}"
echo -e "${GREEN}${BOLD}  ConvoCX CT setup complete.${NC}"
echo -e "${BOLD}$(printf '=%.0s' {1..60})${NC}"
echo ""
echo -e "${YELLOW}Next steps:${NC}"
echo ""
echo "  1. Edit ${CONVOX_HOME}/.env — fill in ALL secrets"
echo "     nano ${CONVOX_HOME}/.env"
echo ""
echo "  2. Add your CI deploy SSH key:"
echo "     echo 'ssh-ed25519 AAAA...' >> /home/${CONVOX_USER}/.ssh/authorized_keys"
echo ""
echo "  3. Create a Cloudflare Tunnel and add the token to .env"
echo "     https://one.dash.cloudflare.com → Zero Trust → Tunnels"
echo ""
echo "  4. Log in to GHCR (if images are private):"
echo "     echo 'YOUR_GITHUB_TOKEN' | docker login ghcr.io -u YOUR_USERNAME --password-stdin"
echo ""
echo "  5. Do a test start:"
echo "     cd ${CONVOX_HOME} && docker compose -f docker/docker-compose.prod.yml up -d"
echo ""
echo "  6. Verify health:"
echo "     bash ${CONVOX_HOME}/scripts/healthcheck.sh"
echo ""
echo "  7. Add GitHub Actions secrets (Settings → Secrets and variables → Actions):"
echo "     PRODUCTION_HOST, PRODUCTION_USER (${CONVOX_USER}), PRODUCTION_SSH_KEY, PRODUCTION_DOMAIN"
echo ""
echo "  8. Push to main or trigger workflow_dispatch → production"
