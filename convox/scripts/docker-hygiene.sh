#!/usr/bin/env bash
# docker-hygiene.sh — safe, periodic server cleanup for ConvoCX hosts.
# Run weekly from cron (e.g. Sundays 03:30 UTC) on staging/production CTs:
#   30 3 * * 0 root /opt/convox/scripts/docker-hygiene.sh >> /var/log/convox-hygiene.log 2>&1
#
# Removes stopped containers older than 24h, dangling/unused images older than
# 72h, and build cache older than 7d. It never touches running containers,
# named volumes, networks in use, or the active deploy/webhook projects.
set -euo pipefail

echo "== ConvoCX docker hygiene: $(date -u +%FT%TZ) =="
echo "-- Disk before"
df -h / /var/lib/docker 2>/dev/null | tail -n +1 || true

echo "-- Removing stopped containers older than 24h"
docker container prune -f --filter 'until=24h'

echo "-- Removing dangling images older than 72h"
docker image prune -f --filter 'until=72h'

echo "-- Removing unused images older than 72h (not referenced by a container)"
docker image prune -a -f --filter 'until=72h'

echo "-- Removing build cache older than 7d (keep 2GB)"
docker builder prune -f --filter 'until=168h' --keep-storage 2GB || docker builder prune -f --filter 'until=168h'

echo "-- Removing unused networks older than 72h"
docker network prune -f --filter 'until=72h'

echo "-- Disk after"
df -h / /var/lib/docker 2>/dev/null | tail -n +1 || true
echo "== Done =="
