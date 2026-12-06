#!/usr/bin/env bash
# Company-separated backup to S3
# - Backs up project folder and per-company DB data
# - Runs with low CPU/IO priority
# - Skips if system load is too high
# - Runs every 5 minutes via cron
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
PROJECT_DIR="$(dirname "$INFRA_DIR")"
LOG_DIR="${PROJECT_DIR}/logs"
LOG_FILE="${LOG_DIR}/company-backup.log"

mkdir -p "$LOG_DIR"

# --- Load env ---
set -a
source "$PROJECT_DIR/.env" 2>/dev/null || true
set +a

S3_ENDPOINT="${S3_ENDPOINT:-http://192.168.1.92:3900}"
S3_BUCKET="${S3_BUCKET:-paperclip}"
S3_REGION="${S3_REGION:-garage}"
S3_PREFIX="company-backups"

# --- Load threshold (skip if 1-min loadavg > N cores * 0.8) ---
CPU_CORES="$(nproc 2>/dev/null || echo 4)"
# Can be overridden via env var LOAD_THRESHOLD
if [ -z "${LOAD_THRESHOLD:-}" ]; then
  LOAD_THRESHOLD_FACTOR="${LOAD_THRESHOLD_FACTOR:-0.8}"
  LOAD_THRESHOLD="$(awk "BEGIN { printf \"%d\", $CPU_CORES * $LOAD_THRESHOLD_FACTOR }" 2>/dev/null)"
  LOAD_THRESHOLD="${LOAD_THRESHOLD:-2}"
fi

read -r LOAD_1M _ < /proc/loadavg 2>/dev/null || LOAD_1M="0"
CURRENT_LOAD="${LOAD_1M%.*}"
CURRENT_LOAD="${CURRENT_LOAD:-0}"

# --- Resolve aws binary ---
AWS_BIN=""
for candidate in "$HOME/.local/bin/aws" "$(command -v aws 2>/dev/null || true)" /usr/local/bin/aws /usr/bin/aws; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    AWS_BIN="$candidate"
    break
  fi
done

# --- Resolve node binary ---
NODE_BIN=""
if node_path="$(command -v node 2>/dev/null)" && [ -x "$node_path" ]; then
  NODE_BIN="$(dirname "$node_path")"
fi

# --- Main ---
{
  echo "=== $(date -u +%Y-%m-%dT%H:%M:%SZ) ==="
  echo "CPU cores: $CPU_CORES | Load threshold: $LOAD_THRESHOLD | Current 1min load: ${LOAD_1M}"

  # Check system load — skip if too high
  if [ "$CURRENT_LOAD" -ge "$LOAD_THRESHOLD" ] 2>/dev/null; then
    echo "SYSTEM LOAD HIGH (${LOAD_1M} >= ${LOAD_THRESHOLD}) — skipping backup this cycle"
    echo ""
    exit 0
  fi
  echo "System load OK (${LOAD_1M} < ${LOAD_THRESHOLD}) — proceeding"

  # Check required tools
  if [ -z "$AWS_BIN" ]; then
    echo "FATAL: aws CLI not found"
    exit 1
  fi
  if [ -z "$NODE_BIN" ]; then
    echo "FATAL: node not found"
    exit 1
  fi
  export PATH="$NODE_BIN:$PATH"
  echo "aws: $($AWS_BIN --version 2>&1 | head -1)"
  echo "node: $(node --version)"

  # 1. Export per-company data from DB
  TEMP_DIR="$(mktemp -d)"
  echo "Exporting per-company DB data to ${TEMP_DIR}..."
  cd "$INFRA_DIR" && node "$SCRIPT_DIR/export-company-data.js" "$TEMP_DIR" 2>&1
  echo "Export complete."

  # 2. Sync per-company data to S3
  echo "Syncing per-company data to S3..."
  TIMESTAMP="$(date -u +%Y/%m/%d/%H%M)"
  for company_dir in "$TEMP_DIR"/*/; do
    [ -d "$company_dir" ] || continue
    company_name="$(basename "$company_dir")"
    s3_path="${S3_PREFIX}/${company_name}/${TIMESTAMP}/"
    echo "  Uploading ${company_name} to s3://${S3_BUCKET}/${s3_path}"
    $AWS_BIN s3 sync "$company_dir" "s3://${S3_BUCKET}/${s3_path}" \
      --endpoint-url "$S3_ENDPOINT" \
      --region "$S3_REGION" 2>&1
  done

  # 3. Upload latest per-company data (overwrite for easy access)
  echo "Updating latest symlink-style prefixes..."
  for company_dir in "$TEMP_DIR"/*/; do
    [ -d "$company_dir" ] || continue
    company_name="$(basename "$company_dir")"
    latest_path="${S3_PREFIX}/${company_name}/latest/"
    $AWS_BIN s3 sync "$company_dir" "s3://${S3_BUCKET}/${latest_path}" \
      --endpoint-url "$S3_ENDPOINT" \
      --region "$S3_REGION" \
      --delete 2>&1
  done

  # Cleanup
  rm -rf "$TEMP_DIR"
  echo "Backup cycle complete."
  echo ""
} >> "$LOG_FILE" 2>&1

# Keep last 500 lines
tail -n 500 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "$LOG_FILE"
