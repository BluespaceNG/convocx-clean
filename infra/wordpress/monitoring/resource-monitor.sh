#!/usr/bin/env bash
set -euo pipefail

# WordPress Resource Monitor
# Reports CPU, memory, and disk usage for all containers

echo "=== WordPress Resource Monitor ==="
echo ""
echo "Timestamp: $(date -u '+%Y-%m-%d %H:%M:%S UTC')"
echo ""

# Container resource usage
echo "Container Resource Usage:"
echo "-------------------------"
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.NetIO}}\t{{.BlockIO}}" \
  $(docker ps --filter "name=wp-" --format "{{.Names}}" 2>/dev/null) 2>/dev/null || echo "No WordPress containers running"

echo ""

# Disk usage by volume
echo "Volume Disk Usage:"
echo "------------------"
docker system df -v | grep -E "(wp-|VOLUME NAME)" || echo "No WordPress volumes found"

echo ""

# Top processes by memory
echo "Top Processes by Memory:"
echo "------------------------"
ps aux --sort=-%mem | head -10

echo ""

# Network connections
echo "Active Connections:"
echo "-------------------"
ss -tunap | grep -E "(80|443|3306|6379)" | head -10 || echo "No active connections on monitored ports"

echo ""

# Recent container restarts
echo "Recent Restarts (last 24h):"
echo "----------------------------"
docker ps -a --filter "since=24 hours ago" --format "{{.Names}} - Status: {{.Status}}" | grep -i "restart" || echo "No recent restarts"
