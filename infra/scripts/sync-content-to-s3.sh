#!/usr/bin/env bash
# S3 Content Sync Wrapper — hardened for cron execution
# Sources node via NVM (cron has no PATH), loads .env, runs the Node.js sync engine
# Logs all output and trims to last 1000 lines

set -euo pipefail

# --- 1. Resolve node binary reliably ---
NODE_BIN=""

# First: command -v (works if node is on PATH, even limited cron PATH)
if node_path="$(command -v node 2>/dev/null)" && [ -x "$node_path" ]; then
  NODE_BIN="$(dirname "$node_path")"
fi

# Second: NVM — source the init script so shims are set up
if [ -z "$NODE_BIN" ]; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [ -s "$NVM_DIR/nvm.sh" ]; then
    # shellcheck source=/dev/null
    . "$NVM_DIR/nvm.sh" 2>/dev/null
  fi
  if node_path="$(command -v node 2>/dev/null)" && [ -x "$node_path" ]; then
    NODE_BIN="$(dirname "$node_path")"
  fi
fi

# Third: enumerate NVM version directories directly
if [ -z "$NODE_BIN" ] && [ -d "$NVM_DIR/versions/node" ]; then
  for nvm_ver in "$NVM_DIR/versions/node/"v*/bin/node; do
    if [ -x "$nvm_ver" ]; then
      NODE_BIN="$(dirname "$nvm_ver")"
      break
    fi
  done
fi

# Fourth: known paths including the paperclip NVM install
if [ -z "$NODE_BIN" ]; then
  for fallback in \
    /usr/local/bin/node /usr/bin/node /snap/bin/node \
    /home/paperclip/.nvm/versions/node/*/bin/node; do
    if [ -x "$fallback" ]; then
      NODE_BIN="$(dirname "$fallback")"
      break
    fi
  done
fi

if [ -z "$NODE_BIN" ]; then
  echo "FATAL: node not found via command -v, NVM, or any fallback path" >&2
  exit 1
fi

export PATH="$NODE_BIN:$PATH"

# --- 2. Resolve directory paths ---
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
PROJECT_DIR="$(dirname "$INFRA_DIR")"
LOG_DIR="${PROJECT_DIR}/logs"
LOG_FILE="${LOG_DIR}/s3-content-sync.log"

mkdir -p "$LOG_DIR"

# --- 3. Load project root .env ---
set -a
source "$PROJECT_DIR/.env" 2>/dev/null || true
set +a

# Export AWS region for S3 client (Garage)
export AWS_REGION="${AWS_REGION:-garage}"

# --- 4. Run the sync ---
{
  echo "--- $(date -u +%Y-%m-%dT%H:%M:%SZ) ---"
  echo "Node: $(node --version)"
  echo "S3 endpoint: $(grep -o 'S3_ENDPOINT=[^ ]*' "$PROJECT_DIR/.env" 2>/dev/null | head -1 || echo 'from .env')"
  cd "$INFRA_DIR" && node sync-content-to-s3.js 2>&1
  echo ""
} >> "$LOG_FILE" 2>&1

# Keep last 1000 lines
tail -n 1000 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "$LOG_FILE"
