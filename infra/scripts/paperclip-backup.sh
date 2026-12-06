#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
PROJECT_DIR="$(dirname "$INFRA_DIR")"
LOG_DIR="${PROJECT_DIR}/logs"
LOG_FILE="${LOG_DIR}/paperclip-backup.log"

mkdir -p "$LOG_DIR"

set -a
source "$PROJECT_DIR/.env" 2>/dev/null || true
set +a

NODE_BIN=""
if [ -n "${NVM_DIR:-}" ] && [ -f "${NVM_DIR}/nvm.sh" ]; then
  source "${NVM_DIR}/nvm.sh" 2>/dev/null || true
fi

for candidate in \
  "$(command -v node 2>/dev/null || true)" \
  "${HOME}/.nvm/versions/node/$(ls ${HOME}/.nvm/versions/node/ 2>/dev/null | tail -1)/bin/node" \
  /usr/local/bin/node \
  /usr/bin/node; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    NODE_BIN="$candidate"
    break
  fi
done

if [ -z "$NODE_BIN" ]; then
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) FATAL: node not found" >> "$LOG_FILE"
  exit 1
fi

{
  echo "--- $(date -u +%Y-%m-%dT%H:%M:%SZ) ---"
  echo "Node: $($NODE_BIN --version)"
  cd "$PROJECT_DIR" && "$NODE_BIN" "$INFRA_DIR/paperclip-backup.js" "$@" 2>&1
  echo "Exit: $?"
  echo ""
} >> "$LOG_FILE" 2>&1

tail -n 1000 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "$LOG_FILE"
