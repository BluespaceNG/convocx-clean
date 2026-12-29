#!/bin/bash
# ============================================
# WordPress Monitoring Setup
# ============================================
# Sets up monitoring for the WordPress stack.
# Includes health check verification and resource monitoring.
#
# Usage: bash setup-monitoring.sh
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
MONITORING_DIR="$INFRA_DIR/wordpress/monitoring"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

# ============================================
# Health Check Script
# ============================================
log_info "Creating health check script..."

cat > "$MONITORING_DIR/health-check.sh" << 'SCRIPT'
#!/bin/bash
# WordPress Health Check - runs every 5 minutes via cron
# Checks service health and sends alerts on failure

ALERT_EMAIL="${ALERT_EMAIL:-admin@yourdomain.com}"
SERVICES=("wp-prod-db" "wp-prod-redis" "wp-prod-php" "wp-prod-nginx" "wp-prod-cron")
FAILURES=()

for service in "${SERVICES[@]}"; do
    if ! docker ps --filter "name=$service" --filter "status=running" --format "{{.Names}}" | grep -q "$service"; then
        FAILURES+=("$service is not running")
    fi
done

# Check disk usage
DISK_USAGE=$(df -h / | awk 'NR==2 {print $5}' | tr -d '%')
if [ "$DISK_USAGE" -gt 80 ]; then
    FAILURES+=("Disk usage at ${DISK_USAGE}%")
fi

# Check memory usage
MEM_USAGE=$(free | awk '/^Mem:/ {printf "%.0f", $3/$2 * 100}')
if [ "$MEM_USAGE" -gt 90 ]; then
    FAILURES+=("Memory usage at ${MEM_USAGE}%")
fi

# Check database connectivity
if docker exec wp-prod-db mysqladmin ping -h localhost -u root -p"${WP_DB_ROOT_PASSWORD}" &>/dev/null; then
    : # DB is healthy
else
    FAILURES+=("Database connection failed")
fi

# Report
if [ ${#FAILURES[@]} -gt 0 ]; then
    echo "WordPress Health Check FAILED - $(date)"
    for failure in "${FAILURES[@]}"; do
        echo "  - $failure"
    done
    # Send email alert (if mail is configured)
    if command -v mail &>/dev/null; then
        printf "%s\n" "${FAILURES[@]}" | mail -s "WordPress Health Alert" "$ALERT_EMAIL"
    fi
    exit 1
else
    echo "WordPress Health Check OK - $(date)"
    exit 0
fi
SCRIPT

chmod +x "$MONITORING_DIR/health-check.sh"

# ============================================
# Resource Monitor Script
# ============================================
log_info "Creating resource monitoring script..."

cat > "$MONITORING_DIR/resource-monitor.sh" << 'SCRIPT'
#!/bin/bash
# Resource usage report for WordPress containers
# Run periodically to track resource trends

echo "=== WordPress Resource Report - $(date) ==="
echo ""
echo "Container Resource Usage:"
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}\t{{.BlockIO}}" \
    wp-prod-db wp-prod-redis wp-prod-php wp-prod-nginx wp-prod-cron 2>/dev/null || echo "  (containers not running)"

echo ""
echo "Disk Usage:"
echo "  Database volume: $(docker system df -v 2>/dev/null | grep wp-db-data | awk '{print $4}' || echo 'N/A')"
echo "  WordPress data:  $(docker system df -v 2>/dev/null | grep wp-data | awk '{print $4}' || echo 'N/A')"
echo "  Redis data:      $(docker system df -v 2>/dev/null | grep wp-redis-data | awk '{print $4}' || echo 'N/A')"

echo ""
echo "System Resources:"
echo "  CPU: $(top -bn1 | grep 'Cpu(s)' | awk '{print $2}')% used"
echo "  Memory: $(free -m | awk '/^Mem:/ {printf "%.0f%% (%.0fMB/%.0fMB)", $3/$2*100, $3, $2}')"
echo "  Disk: $(df -h / | awk 'NR==2 {printf "%s used of %s (%s available)", $3, $2, $4}')"

echo ""
echo "Uptime: $(uptime)"
SCRIPT

chmod +x "$MONITORING_DIR/resource-monitor.sh"

# ============================================
# Uptime Kuma Monitoring (optional)
# ============================================
log_info "Creating Uptime Kuma monitoring config..."

cat > "$MONITORING_DIR/docker-compose.monitoring.yml" << 'EOF'
services:
  uptime-kuma:
    image: louislam/uptime-kuma:1
    container_name: wp-monitoring
    volumes:
      - uptime-kuma-data:/app/data
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.monitoring.rule=Host(`monitor.${WP_DOMAIN}`)"
      - "traefik.http.routers.monitoring.entrypoints=websecure"
      - "traefik.http.routers.monitoring.tls.certresolver=letsencrypt"
      - "traefik.http.services.monitoring.loadbalancer.server.port=3001"
    networks:
      - marketing-stack
    restart: unless-stopped
    profiles:
      - monitoring

networks:
  marketing-stack:
    external: true

volumes:
  uptime-kuma-data:
EOF

# ============================================
# Setup Cron Jobs
# ============================================
log_info "Setting up monitoring cron jobs..."

# Health check every 5 minutes
HEALTH_CRON="*/5 * * * * ${MONITORING_DIR}/health-check.sh >> ${MONITORING_DIR}/health-check.log 2>&1"

# Resource report every hour
RESOURCE_CRON="0 * * * * ${MONITORING_DIR}/resource-monitor.sh >> ${MONITORING_DIR}/resource-report.log 2>&1"

if crontab -l 2>/dev/null | grep -q "health-check.sh"; then
    log_info "Health check cron already installed"
else
    (crontab -l 2>/dev/null; echo "$HEALTH_CRON"; echo "$RESOURCE_CRON") | crontab - # skylos: ignore[SKY-D339] monitoring setup script installs cron schedule
    log_info "Monitoring cron jobs installed"
fi

# ============================================
# Summary
# ============================================
echo ""
log_info "============================================"
log_info "Monitoring Setup Complete"
log_info "============================================"
echo ""
log_info "Scripts created:"
echo "  - health-check.sh (runs every 5 min)"
echo "  - resource-monitor.sh (runs every hour)"
echo ""
log_info "To enable Uptime Kuma:"
echo "  cd $INFRA_DIR/wordpress"
echo "  docker compose --env-file .env -f docker-compose.yml -f monitoring/docker-compose.monitoring.yml --profile monitoring up -d"
echo ""
log_info "Check monitoring:"
echo "  bash ${MONITORING_DIR}/health-check.sh"
echo "  bash ${MONITORING_DIR}/resource-monitor.sh"
echo ""
