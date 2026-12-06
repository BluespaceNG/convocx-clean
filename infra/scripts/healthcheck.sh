#!/usr/bin/env bash
set -euo pipefail

# Marketing Stack Health Check Script
# Checks all services are running and healthy

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "=== Marketing Stack Health Check ==="
echo ""

SERVICES=("marketing-traefik" "marketing-mautic-db" "marketing-mautic" "marketing-n8n-db" "marketing-n8n" "marketing-tracardi-es" "marketing-tracardi" "marketing-tracardi-redis" "marketing-content-sync")

ALL_HEALTHY=true

for service in "${SERVICES[@]}"; do
  status=$(docker inspect --format='{{.State.Status}}' "$service" 2>/dev/null || echo "not_found")
  health=$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}no_healthcheck{{end}}' "$service" 2>/dev/null || echo "unknown")

  if [ "$status" = "running" ]; then
    if [ "$health" = "healthy" ] || [ "$health" = "no_healthcheck" ]; then
      echo "[OK]    ${service} - running (${health})"
    else
      echo "[WARN]  ${service} - running (health: ${health})"
      ALL_HEALTHY=false
    fi
  else
    echo "[FAIL]  ${service} - ${status}"
    ALL_HEALTHY=false
  fi
done
echo ""

# --- S3 Content Sync Health Check ---
SYNC_LOG="$(dirname "$SCRIPT_DIR")/../logs/s3-content-sync.log"
SYNC_CONTAINER="marketing-content-sync"
if docker inspect "$SYNC_CONTAINER" &>/dev/null; then
  SYNC_STATUS=$(docker inspect --format='{{.State.Status}}' "$SYNC_CONTAINER")
  if [ "$SYNC_STATUS" = "running" ]; then
    echo "[OK]    S3 content sync - container running (${SYNC_CONTAINER})"
  else
    echo "[FAIL]  S3 content sync - container ${SYNC_STATUS}"
    ALL_HEALTHY=false
  fi
elif [ -f "$SYNC_LOG" ]; then
  LAST_SYNC=$(stat -c %Y "$SYNC_LOG")
  NOW=$(date +%s)
  SYNC_AGE=$((NOW - LAST_SYNC))
  if [ "$SYNC_AGE" -le 300 ]; then
    echo "[OK]    S3 content sync - last run ${SYNC_AGE}s ago (ad-hoc mode)"
  else
    echo "[WARN]  S3 content sync - stale (${SYNC_AGE}s since last log write)"
    ALL_HEALTHY=false
  fi
else
  echo "[WARN]  S3 content sync - not deployed (no container or log file)"
fi

echo ""
if $ALL_HEALTHY; then
  echo "All services healthy."
else
  echo "Some services need attention. Run 'docker compose logs <service>' for details."
  exit 1
fi
