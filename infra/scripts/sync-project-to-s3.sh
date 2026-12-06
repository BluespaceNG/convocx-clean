#!/usr/bin/env bash
set -euo pipefail

# Project folder incremental backup to S3 (runs every 2 min via cron)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
PROJECT_DIR="$(dirname "$INFRA_DIR")"
LOG_DIR="${PROJECT_DIR}/logs"
LOG_FILE="${LOG_DIR}/s3-project-sync.log"

mkdir -p "$LOG_DIR"

# Load .env for S3 credentials
set -a
source "$PROJECT_DIR/.env" 2>/dev/null || true
set +a

S3_ENDPOINT="${S3_ENDPOINT:-http://192.168.1.92:3900}"
S3_BUCKET="${S3_BUCKET:-paperclip}"
S3_REGION="${S3_REGION:-garage}"
S3_PREFIX="project-backups/paperclip-app"

# Resolve aws binary (cron may not have ~/.local/bin on PATH)
AWS_BIN=""
for candidate in "$HOME/.local/bin/aws" "$(command -v aws 2>/dev/null || true)" /usr/local/bin/aws /usr/bin/aws; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    AWS_BIN="$candidate"
    break
  fi
done

if [ -z "$AWS_BIN" ]; then
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) FATAL: aws CLI not found" | tee -a "$LOG_FILE"
  exit 1
fi

{
  echo "--- $(date -u +%Y-%m-%dT%H:%M:%SZ) ---"
  "$AWS_BIN" s3 sync "$PROJECT_DIR/" "s3://${S3_BUCKET}/${S3_PREFIX}/" \
    --endpoint-url "$S3_ENDPOINT" \
    --region "$S3_REGION" \
    --delete \
    --exclude ".env" \
    --exclude "node_modules/*" \
    --exclude "logs/*" \
    --exclude ".git/*" \
    --exclude "=22." \
    2>&1
  echo "Exit code: $?"
  echo ""
} >> "$LOG_FILE" 2>&1

tail -n 500 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "$LOG_FILE"
