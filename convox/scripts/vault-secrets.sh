#!/usr/bin/env bash
# ================================================
# ConvoCX — Secrets Vault provisioning (FR-10.1, CON-835)
# ================================================
# Secret values NEVER live in the repo. They are stored on the CT in a
# root-only directory (the vault) and rendered into the compose `.env` at
# provision time. The `.env` file is gitignored and chmod 600.
#
# Usage:
#   ./scripts/vault-secrets.sh            # create vault + .env (idempotent)
#   ./scripts/vault-secrets.sh --rotate   # regenerate generated secrets
#   ./scripts/vault-secrets.sh --print-env  # emit .env to stdout (deploy-time)
#
# Vault layout:
#   /opt/convox/secrets/<SECRET_NAME>     # one secret per file, 0600, root
#   /opt/convox/.env                      # rendered compose env, 0600
#
# Provider integration (optional, KMS-backed FR-10.1):
#   Set VAULT_PROVIDER=aws|gcp|k8s and a fetch hook via VAULT_FETCH_CMD.
#   The default provider is `local` (root-only directory). Integrations can
#   be added without changing callers: secrets are always materialized as
#   root-only files, then rendered into .env at deploy.
# ================================================
set -euo pipefail

VAULT_DIR="${VAULT_DIR:-/opt/convox/secrets}"
ENV_FILE="${ENV_FILE:-/opt/convox/.env}"
TEMPLATE="${TEMPLATE:-$(dirname "$0")/../.env.production.example}"
VAULT_PROVIDER="${VAULT_PROVIDER:-local}"
ROTATE="${ROTATE:-0}"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
step() { echo -e "\n${BOLD:-}${GREEN}[+]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err() { echo -e "${RED}[-]${NC} $1"; exit 1; }

# Secrets that must be generated locally (no external source).
GENERATED_SECRETS=(
  POSTGRES_PASSWORD
  REDIS_PASSWORD
  JWT_SECRET
  ENCRYPTION_KEY
  PORTAL_SECRET_KEY_BASE
  PORTAL_POSTGRES_PASSWORD
  PORTAL_REDIS_PASSWORD
  PORTAL_WEBHOOK_SECRET
  GRAFANA_ADMIN_PASSWORD
  DEPLOY_WEBHOOK_SECRET
)

generate_secret() {
  local name="$1"
  case "$name" in
    ENCRYPTION_KEY) openssl rand -hex 32 ;;
    PORTAL_SECRET_KEY_BASE) openssl rand -hex 64 ;;
    *) openssl rand -hex 32 ;;
  esac
}

for arg in "$@"; do
  case "$arg" in
    --rotate) ROTATE=1 ;;
    --print-env) ROTATE=0; ENV_FILE="/dev/stdout" ;;
  esac
done

if [ "$VAULT_PROVIDER" != "local" ] && [ -z "${VAULT_FETCH_CMD:-}" ]; then
  err "VAULT_PROVIDER=${VAULT_PROVIDER} requires VAULT_FETCH_CMD to fetch secrets."
fi

if [ "$ENV_FILE" != "/dev/stdout" ]; then
  mkdir -p "$VAULT_DIR"
  chmod 700 "$VAULT_DIR"
  step "Vault dir ready: ${VAULT_DIR} (provider: ${VAULT_PROVIDER})"
fi

fetch_secret() {
  local name="$1"
  local vault_file="${VAULT_DIR}/${name}"
  local fetched=""

  if [ -n "${VAULT_FETCH_CMD:-}" ]; then
    fetched="$(${VAULT_FETCH_CMD} "$name" 2>/dev/null || true)"
  fi

  if [ -n "$fetched" ]; then
    printf '%s' "$fetched" > "$vault_file"
  elif [ ! -f "$vault_file" ] || [ "$ROTATE" = "1" ]; then
    local generated=""
    for g in "${GENERATED_SECRETS[@]}"; do
      if [ "$g" = "$name" ]; then
        generated="$(generate_secret "$name")"
        break
      fi
    done
    if [ -z "$generated" ]; then
      # Optional secret with no source — leave unset.
      rm -f "$vault_file"
      return 1
    fi
    printf '%s' "$generated" > "$vault_file"
  fi

  if [ "$ENV_FILE" != "/dev/stdout" ]; then
    chmod 600 "$vault_file"
    chown root:root "$vault_file" 2>/dev/null || true
  fi
}

step "Provisioning secrets into vault..."
# Full secret list = template vars that hold real secrets + the generated set
# (so required secrets like ENCRYPTION_KEY are provisioned even if absent
# from the example template).
ALL_SECRET_VARS=$(grep -oE '^[A-Z0-9_]+=' "$TEMPLATE" | sed 's/=//' | sort -u)
for name in $ALL_SECRET_VARS "${GENERATED_SECRETS[@]}"; do
  case "$name" in
    *_URL|*_HOST|*_PORT|*_DOMAIN|*_EMAIL|*_REGION|*_APP|NODE_ENV|MAX_BODY_SIZE|JWT_EXPIRES_IN|APP_NAME|APP_PORT|APP_HOST|APP_URL|FRONTEND_PORT|FRONTEND_URL|SMTP_PORT|PROMETHEUS_PORT|GRAFANA_PORT|S3_BACKUP_BUCKET|*_ID|*_NAME)
      continue ;;
  esac
  fetch_secret "$name" || true
done

step "Rendering ${ENV_FILE} from vault + template..."
render_env() {
  local line key val
  while IFS= read -r line; do
    case "$line" in
      \#*|'') printf '%s\n' "$line"; continue ;;
    esac
    key="${line%%=*}"
    if [ -f "${VAULT_DIR}/${key}" ]; then
      val="$(cat "${VAULT_DIR}/${key}")"
      printf '%s=%s\n' "$key" "$val"
    else
      printf '%s\n' "$line"
    fi
  done < "$TEMPLATE"

  # Emit generated secrets that are not part of the template (e.g.
  # ENCRYPTION_KEY) so the rendered env is always complete.
  for key in "${GENERATED_SECRETS[@]}"; do
    if [ -f "${VAULT_DIR}/${key}" ] && ! grep -qE "^${key}=" "$TEMPLATE"; then
      printf '%s=%s\n' "$key" "$(cat "${VAULT_DIR}/${key}")"
    fi
  done
}

if [ "$ENV_FILE" = "/dev/stdout" ]; then
  render_env
else
  render_env > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  chown root:root "$ENV_FILE" 2>/dev/null || true
  echo "  Secrets written to ${ENV_FILE} (0600, root)."
  echo "  DO NOT commit or paste the vault dir. It is gitignored."
fi

step "Done."