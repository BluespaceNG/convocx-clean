#!/usr/bin/env bash
set -euo pipefail

PG_BIN="/home/paperclip/paperclip-app/node_modules/@embedded-postgres/linux-x64/native/bin/pg_ctl"
PG_DATA="/home/paperclip/.paperclip/instances/default/db"
PG_LOG="/home/paperclip/.paperclip/instances/default/logs/postgres.log"
PG_PORT=54329
MAX_WAIT=30

if ss -tlnp 2>/dev/null | grep -q ":${PG_PORT} "; then
  echo "PostgreSQL already listening on port ${PG_PORT}"
  exit 0
fi

if [ -f "${PG_DATA}/postmaster.pid" ]; then
  PID=$(head -1 "${PG_DATA}/postmaster.pid" 2>/dev/null || true)
  if [ -n "$PID" ] && ! kill -0 "$PID" 2>/dev/null; then
    echo "Removing stale postmaster.pid"
    rm -f "${PG_DATA}/postmaster.pid"
  fi
fi

echo "Starting embedded PostgreSQL on port ${PG_PORT}..."
"$PG_BIN" -D "$PG_DATA" -l "$PG_LOG" -w start -o "-p ${PG_PORT}"

WAITED=0
while ! ss -tlnp 2>/dev/null | grep -q ":${PG_PORT} "; do
  sleep 1
  WAITED=$((WAITED + 1))
  if [ "$WAITED" -ge "$MAX_WAIT" ]; then
    echo "ERROR: PostgreSQL did not start within ${MAX_WAIT}s"
    tail -20 "$PG_LOG"
    exit 1
  fi
done

echo "PostgreSQL started successfully on port ${PG_PORT}"
