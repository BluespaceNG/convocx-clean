#!/usr/bin/env bash
# ConvoCX - Database backup script
# Usage: ./backup.sh [s3]
#   ./backup.sh       - local backup only
#   ./backup.sh s3    - upload backup to S3 after local save

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TIMESTAMP=$(date -u +%Y%m%d_%H%M%S)
BACKUP_DIR="${SCRIPT_DIR}/../backups"
BACKUP_FILE="${BACKUP_DIR}/convox_backup_${TIMESTAMP}.tar.gz"

mkdir -p "${BACKUP_DIR}"

echo "=== ConvoCX Backup ${TIMESTAMP} ==="

# Create temp directory for dump files
TMPDIR=$(mktemp -d)
trap 'rm -rf ${TMPDIR}' EXIT

# PostgreSQL dump
echo "Dumping PostgreSQL..."
docker exec convox-postgres pg_dump \
  -U "${POSTGRES_USER:-convox}" \
  -d "${POSTGRES_DB:-convox}" \
  --no-owner --no-acl --clean \
  > "${TMPDIR}/postgres_dump.sql" || echo "WARNING: Postgres dump failed"

# Redis backup (trigger BGSAVE, then copy RDB)
echo "Saving Redis..."
docker exec convox-redis redis-cli --raw BGSAVE > /dev/null 2>&1 || echo "WARNING: Redis BGSAVE failed"
sleep 5
docker cp convox-redis:/data/dump.rdb "${TMPDIR}/redis_dump.rdb" 2>/dev/null || echo "WARNING: Redis copy failed"

# Archive everything
echo "Creating archive..."
tar -czf "${BACKUP_FILE}" -C "${TMPDIR}" .

BACKUP_SIZE=$(du -h "${BACKUP_FILE}" | cut -f1)
echo "Backup created: ${BACKUP_FILE} (${BACKUP_SIZE})"

# Clean up old backups (keep last 14 days)
find "${BACKUP_DIR}" -name "convox_backup_*.tar.gz" -mtime +14 -delete

# Optionally upload to S3
if [ "${1:-}" = "s3" ] && [ -n "${S3_BACKUP_BUCKET:-}" ]; then
  echo "Uploading to S3..."
  aws s3 cp "${BACKUP_FILE}" "s3://${S3_BACKUP_BUCKET}/backups/${TIMESTAMP}/" \
    --endpoint-url "${S3_ENDPOINT:-}" \
    --region "${S3_REGION:-us-east-1}" \
    || echo "WARNING: S3 upload failed"
fi

echo "Backup complete."
