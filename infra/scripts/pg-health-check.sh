#!/usr/bin/env bash
# PostgreSQL health check and auto-recovery script
# - Checks if PostgreSQL process is running
# - Tests database connection with retries
# - Only restarts Paperclip when PostgreSQL process is dead
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
PROJECT_DIR="$(dirname "$INFRA_DIR")"
LOG_DIR="${PROJECT_DIR}/logs"
LOG_FILE="${LOG_DIR}/pg-health.log"
COOLDOWN_FILE="${LOG_DIR}/.pg-restart-cooldown"
COOLDOWN_SEC=600
PM2="${PROJECT_DIR}/node_modules/.bin/pm2"

mkdir -p "$LOG_DIR"

# --- Load env ---
set -a
source "$PROJECT_DIR/.env" 2>/dev/null || true
set +a

PGHOST="${PGHOST:-localhost}"
PGPORT="${PGPORT:-54329}"
PGUSER="${PGUSER:-postgres}"
PGPASSWORD="${PGPASSWORD:-}"
PGDATABASE="${PGDATABASE:-paperclip}"
# PGPASSWORD is required — exit early if not set
if [ -z "$PGPASSWORD" ]; then
  echo "ERROR: PGPASSWORD environment variable is required" >&2
  exit 1
fi

# --- Main ---
{
  echo "=== $(date -u +%Y-%m-%dT%H:%M:%SZ) ==="

  # Check if PostgreSQL process is running
  if ! pgrep -f "postgres.*-p ${PGPORT}" > /dev/null 2>&1; then
    echo "CRITICAL: PostgreSQL process not found — restarting Paperclip"

    # Cooldown check
    if [ -f "$COOLDOWN_FILE" ]; then
      LAST_RESTART=$(cat "$COOLDOWN_FILE")
      NOW=$(date +%s)
      if [ $((NOW - LAST_RESTART)) -lt $COOLDOWN_SEC ]; then
        echo "Restart cooldown active (last restart $((NOW - LAST_RESTART))s ago) — skipping"
        echo ""
        exit 0
      fi
    fi

    date +%s > "$COOLDOWN_FILE"
    "$PM2" restart paperclip
    sleep 10
    echo "Paperclip restarted"
    echo ""
    exit 0
  fi

  # Test database connection with retries
  CONN_OK=false
  for i in 1 2 3; do
    export PGPASSWORD
    if PGPASSWORD="$PGPASSWORD" node -e "
      const { Client } = require('pg');
      const client = new Client({
        host: process.env.PGHOST || 'localhost',
        port: parseInt(process.env.PGPORT) || 54329,
        user: process.env.PGUSER || 'paperclip',
        password: process.env.PGPASSWORD,
        database: process.env.PGDATABASE || 'paperclip',
        connectionTimeoutMillis: 5000
      });
      client.connect().then(async () => {
        await client.query('SELECT 1');
        await client.end();
        process.exit(0);
      }).catch(err => {
        console.error('Connection attempt ' + process.argv[2] + ' failed:', err.message);
        process.exit(1);
      });
    " "$i" 2>&1; then
      CONN_OK=true
      break
    fi
    echo "Retry $i/3 failed — waiting 5s"
    sleep 5
  done

  if $CONN_OK; then
    echo "Database connection OK"
  else
    echo "WARNING: Database connection failed after 3 retries — but Postgres process is alive. Not restarting."
    echo "This may be a transient load issue. Manual investigation recommended if persistent."

    # Check if connection fails consistently over a longer window
    FAIL_COUNT_FILE="${LOG_DIR}/.pg-conn-fail-count"
    if [ -f "$FAIL_COUNT_FILE" ]; then
      FAIL_COUNT=$(cat "$FAIL_COUNT_FILE")
      LAST_FAIL=$(stat -c %Y "$FAIL_COUNT_FILE")
      NOW=$(date +%s)
      if [ $((NOW - LAST_FAIL)) -gt 300 ]; then
        FAIL_COUNT=0
      fi
      FAIL_COUNT=$((FAIL_COUNT + 1))
      echo "$FAIL_COUNT" > "$FAIL_COUNT_FILE"
      if [ $FAIL_COUNT -ge 6 ]; then
        echo "CRITICAL: $FAIL_COUNT consecutive connection failures over 5+ min — restarting Paperclip"

        if [ -f "$COOLDOWN_FILE" ]; then
          LAST_RESTART=$(cat "$COOLDOWN_FILE")
          if [ $((NOW - LAST_RESTART)) -lt $COOLDOWN_SEC ]; then
            echo "Restart cooldown active — skipping restart"
            echo ""
            exit 0
          fi
        fi

        date +%s > "$COOLDOWN_FILE"
        rm -f "$FAIL_COUNT_FILE"
        "$PM2" restart paperclip
        sleep 10
        echo "Paperclip restarted"
      fi
    else
      echo "1" > "$FAIL_COUNT_FILE"
    fi
  fi

  echo ""
} >> "$LOG_FILE" 2>&1

# Keep last 500 lines
tail -n 500 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "$LOG_FILE"
