#!/usr/bin/env bash
set -euo pipefail

# WordPress Health Check Script
# Checks all WordPress containers are running and healthy

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"

echo "=== WordPress Health Check ==="
echo ""

SERVICES=("wp-prod-db" "wp-prod-redis" "wp-prod-php" "wp-prod-nginx" "wp-prod-cron")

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

# Check disk usage
DISK_USAGE=$(df -h / | awk 'NR==2 {print $5}' | tr -d '%')
if [ "$DISK_USAGE" -gt 80 ]; then
  echo "[WARN]  Disk usage: ${DISK_USAGE}% (threshold: 80%)"
  ALL_HEALTHY=false
else
  echo "[OK]    Disk usage: ${DISK_USAGE}%"
fi

# Check memory
MEM_TOTAL=$(free -m | awk '/^Mem:/{print $2}')
MEM_USED=$(free -m | awk '/^Mem:/{print $3}')
MEM_PCT=$((MEM_USED * 100 / MEM_TOTAL))
if [ "$MEM_PCT" -gt 90 ]; then
  echo "[WARN]  Memory usage: ${MEM_PCT}% (threshold: 90%)"
  ALL_HEALTHY=false
else
  echo "[OK]    Memory usage: ${MEM_PCT}%"
fi

# Check SSL cert expiry
WP_DOMAIN=$(grep WP_DOMAIN "$INFRA_DIR/.env" 2>/dev/null | cut -d= -f2 | head -1 | tr -d '"' | tr -d "'")
if [ -n "$WP_DOMAIN" ]; then
  EXPIRY=$(echo | openssl s_client -connect "${WP_DOMAIN}:443" -servername "$WP_DOMAIN" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2 || echo "unknown")
  if [ "$EXPIRY" != "unknown" ]; then
    EXPIRY_EPOCH=$(date -d "$EXPIRY" +%s 2>/dev/null || echo 0)
    NOW_EPOCH=$(date +%s)
    DAYS_LEFT=$(( (EXPIRY_EPOCH - NOW_EPOCH) / 86400 ))
    if [ "$DAYS_LEFT" -lt 14 ]; then
      echo "[WARN]  SSL cert expires in ${DAYS_LEFT} days"
      ALL_HEALTHY=false
    else
      echo "[OK]    SSL cert expires in ${DAYS_LEFT} days"
    fi
  fi
fi

echo ""
if $ALL_HEALTHY; then
  echo "All checks passed."
  exit 0
else
  echo "Some checks need attention. Run 'docker compose logs <service>' for details."
  exit 1
fi
