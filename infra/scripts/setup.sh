#!/usr/bin/env bash
set -euo pipefail

# Marketing Stack Setup Script
# Generates secure passwords and creates .env from .env.example

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/.env"
EXAMPLE_FILE="${SCRIPT_DIR}/.env.example"

if [ ! -f "$EXAMPLE_FILE" ]; then
  echo "ERROR: .env.example not found in ${SCRIPT_DIR}"
  exit 1
fi

if [ -f "$ENV_FILE" ]; then
  echo "WARNING: .env already exists at ${ENV_FILE}"
  read -p "Overwrite? (y/N): " confirm
  if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
    echo "Aborted."
    exit 0
  fi
fi

# Generate secure random password
generate_password() {
  openssl rand -base64 32 | tr -d '/+=' | head -c 24
}

echo "Generating secure passwords..."

MAUTIC_DB_PASSWORD=$(generate_password)
MAUTIC_DB_ROOT_PASSWORD=$(generate_password)
N8N_DB_PASSWORD=$(generate_password)
ES_PASSWORD=$(generate_password)
SMTP_PASSWORD_PLACEHOLDER="YOUR_SMTP_PASSWORD_HERE"

echo ""
echo "Generated passwords (save these securely):"
echo "  Mautic DB Password:        ${MAUTIC_DB_PASSWORD}"
echo "  Mautic DB Root:            ${MAUTIC_DB_ROOT_PASSWORD}"
echo "  n8n DB Password:           ${N8N_DB_PASSWORD}"
echo "  Elasticsearch Password:      ${ES_PASSWORD}"
echo ""

# S3 Configuration prompts
echo "S3 Storage Configuration:"
read -p "  S3 Endpoint (e.g., https://s3.us-east-1.amazonaws.com): " S3_ENDPOINT_INPUT
S3_ENDPOINT_INPUT="${S3_ENDPOINT_INPUT:-https://s3.your-region.amazonaws.com}"
read -p "  S3 Access Key: " S3_ACCESS_KEY_INPUT
S3_ACCESS_KEY_INPUT="${S3_ACCESS_KEY_INPUT:-CHANGE_ME_s3_access_key}"
read -p "  S3 Secret Key: " S3_SECRET_KEY_INPUT
S3_SECRET_KEY_INPUT="${S3_SECRET_KEY_INPUT:-CHANGE_ME_s3_secret_key}" # skylos: ignore[SKY-S101] template placeholder, not a credential
read -p "  S3 Region (e.g., us-east-1): " S3_REGION_INPUT
S3_REGION_INPUT="${S3_REGION_INPUT:-your-region}"
echo ""

# Create .env from example with generated passwords
cp "$EXAMPLE_FILE" "$ENV_FILE"

sed -i "s/CHANGE_ME_mautic_db_password/${MAUTIC_DB_PASSWORD}/g" "$ENV_FILE"
sed -i "s/CHANGE_ME_mautic_root_password/${MAUTIC_DB_ROOT_PASSWORD}/g" "$ENV_FILE"
sed -i "s/CHANGE_ME_n8n_db_password/${N8N_DB_PASSWORD}/g" "$ENV_FILE"
sed -i "s/CHANGE_ME_elasticsearch_password/${ES_PASSWORD}/g" "$ENV_FILE"
sed -i "s/CHANGE_ME_smtp_password/${SMTP_PASSWORD_PLACEHOLDER}/g" "$ENV_FILE"
sed -i "s|https://s3.your-region.amazonaws.com|${S3_ENDPOINT_INPUT}|g" "$ENV_FILE"
sed -i "s/CHANGE_ME_s3_access_key/${S3_ACCESS_KEY_INPUT}/g" "$ENV_FILE"
sed -i "s/CHANGE_ME_s3_secret_key/${S3_SECRET_KEY_INPUT}/g" "$ENV_FILE"
sed -i "s/your-region/${S3_REGION_INPUT}/g" "$ENV_FILE"

echo "Created .env file at ${ENV_FILE}"
echo ""
echo "NEXT STEPS:"
echo "1. Edit .env and update domain names, email, and SMTP credentials"
echo "2. Create S3 buckets: marketing-stack-mautic, marketing-stack-n8n, marketing-stack-wordpress, marketing-stack-tracardi, marketing-stack-backups"
echo "3. Run: docker compose up -d"
echo "4. Access services at your configured domains"
echo ""
echo "Default service ports (if accessing directly):"
echo "  Mautic:  http://localhost:8081"
echo "  n8n:     http://localhost:5678"
echo "  Tracardi: http://localhost:8181"
echo "  Traefik: http://localhost:8080 (dashboard)"
echo ""
echo "Currency: NGN (Naira) — set as default for all services"
