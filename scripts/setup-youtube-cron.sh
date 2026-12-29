#!/usr/bin/env bash
#
# setup-youtube-cron.sh
# Sets up automated weekly YouTube stream scheduling via cron.
#
# Usage: bash scripts/setup-youtube-cron.sh [--check]
#   --check  Check if scheduling is already set up (dry run)
#
# This script:
# 1. Verifies that create-youtube-streams.js exists and node is available
# 2. Installs a cron job to run every Saturday at 12:00 UTC+1 (Lagos time)
#    so that Sunday streams are created the day before
# 3. Logs output to scripts/logs/youtube-scheduler.log

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
LOG_DIR="$PROJECT_DIR/scripts/logs"
CRON_MARKER="# AFC-YOUTUBE-SCHEDULER"
NODE_PATH="$(command -v node || true)"
if [[ -z "$NODE_PATH" ]]; then
  echo "ERROR: node not found in PATH. Install node or source nvm first."
  exit 1
fi
CRON_ENTRY="0 11 * * 6 cd $PROJECT_DIR && $NODE_PATH $PROJECT_DIR/scripts/create-youtube-streams.js >> $LOG_DIR/youtube-scheduler.log 2>&1 $CRON_MARKER"

check_only=false
if [[ "${1:-}" == "--check" ]]; then
  check_only=true
fi

echo "=== YouTube Stream Cron Setup ==="
echo "Project: $PROJECT_DIR"

if $check_only; then
  echo ""
  if crontab -l 2>/dev/null | grep -qF "$CRON_MARKER"; then
    echo "Status: SCHEDULER ACTIVE"
    crontab -l 2>/dev/null | grep -F "$CRON_MARKER" # skylos: ignore[SKY-D339] YouTube cron setup status check
  else
    echo "Status: NOT CONFIGURED"
    echo "Run without --check to install the cron job."
  fi
  exit 0
fi

echo ""
echo "Pre-flight checks..."

if ! command -v node &>/dev/null; then
  echo "ERROR: node is not installed or not in PATH."
  exit 1
fi
echo "  [OK] node available: $(node --version)"

if ! command -v npm &>/dev/null; then
  echo "ERROR: npm is not installed or not in PATH."
  exit 1
fi
echo "  [OK] npm available: $(npm --version)"

if [[ ! -f "$PROJECT_DIR/scripts/create-youtube-streams.js" ]]; then
  echo "ERROR: create-youtube-streams.js not found at expected path."
  exit 1
fi
echo "  [OK] create-youtube-streams.js found"

if [[ ! -d "$PROJECT_DIR/node_modules" ]]; then
  echo "WARNING: node_modules not found. Run 'npm install' first."
fi

mkdir -p "$LOG_DIR"
echo "  [OK] Log directory: $LOG_DIR"

(crontab -l 2>/dev/null | grep -vF "$CRON_MARKER"; echo "$CRON_ENTRY") | crontab - # skylos: ignore[SKY-D339] YouTube cron setup installs schedule

echo ""
echo "Cron job installed:"
echo "  Schedule: Every Saturday at 11:00 UTC (12:00 Lagos time)"
echo "  Command:  node scripts/create-youtube-streams.js"
echo "  Log:      $LOG_DIR/youtube-scheduler.log"

if crontab -l 2>/dev/null | grep -qF "$CRON_MARKER"; then
  echo ""
  echo "Verification: Cron job is active."
else
  echo ""
  echo "WARNING: Cron job may not have installed correctly."
  exit 1
fi

echo ""
echo "Setup complete. Streams will be created automatically each Saturday."
echo "Run 'node scripts/create-youtube-streams.js --dry-run' to test without creating."
echo "Run 'bash scripts/setup-youtube-cron.sh --check' to verify the cron job."
