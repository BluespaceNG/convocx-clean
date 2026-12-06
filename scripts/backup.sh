#!/usr/bin/env bash
# ConvoCX - Database backup script
# Usage: ./backup.sh [s3]
#   ./backup.sh       - local backup only
#   ./backup.sh s3    - upload backup to S3 after local save

set -euo pipefail

TIMESTAMP=$(date -u +%Y%m%d_%H%M%S)
BACKUP_DIR="${CONVOX_BACKUP_DIR:-/opt/convox/backups/archives}"
BACKUP_FILE="${BACKUP_DIR}/convox_backup_${TIMESTAMP}.tar.gz"
STATUS_DIR="/opt/convox/backups"
STATUS_FILE="${STATUS_DIR}/last_backup_status"

mkdir -p "${BACKUP_DIR}"
mkdir -p "${STATUS_DIR}"

echo "=== ConvoCX Backup ${TIMESTAMP} ==="

# Pre-backup health checks
echo "Checking services..."
if ! docker ps --format '{{.Names}}' | grep -q "convox-postgres"; then
  echo "FATAL: PostgreSQL container (convox-postgres) is not running"
  exit 1
fi
if ! docker exec convox-postgres pg_isready -U "${POSTGRES_USER:-convox}" -d "${POSTGRES_DB:-convox}" > /dev/null 2>&1; then
  echo "FATAL: PostgreSQL is not accepting connections"
  exit 1
fi
echo "  PostgreSQL: healthy"

if docker ps --format '{{.Names}}' | grep -q "convox-redis"; then
  if docker exec convox-redis redis-cli PING 2>/dev/null | grep -q "PONG"; then
    echo "  Redis: healthy"
  else
    echo "WARNING: Redis is running but not responding to PING"
  fi
else
  echo "WARNING: Redis container not found, skipping Redis backup"
fi

# Create temp directory for dump files
TMPDIR=$(mktemp -d)
trap 'rm -rf ${TMPDIR}' EXIT

# PostgreSQL dump
echo "Dumping PostgreSQL..."
if docker exec convox-postgres pg_dump \
  -U "${POSTGRES_USER:-convox}" \
  -d "${POSTGRES_DB:-convox}" \
  --no-owner --no-acl --clean \
  > "${TMPDIR}/postgres_dump.sql"; then
  PG_DUMP_SIZE=$(wc -c < "${TMPDIR}/postgres_dump.sql")
  echo "  Postgres dump: ${PG_DUMP_SIZE} bytes"
else
  echo "FATAL: Postgres dump failed"
  exit 1
fi

# Redis backup (trigger BGSAVE, then copy RDB)
echo "Saving Redis..."
REDIS_OK=false
if docker ps --format '{{.Names}}' | grep -q "convox-redis"; then
  docker exec convox-redis redis-cli --raw BGSAVE > /dev/null 2>&1 || echo "WARNING: Redis BGSAVE failed"
  sleep 5
  if docker cp convox-redis:/data/dump.rdb "${TMPDIR}/redis_dump.rdb" 2>/dev/null; then
    REDIS_RDB_SIZE=$(wc -c < "${TMPDIR}/redis_dump.rdb")
    echo "  Redis RDB: ${REDIS_RDB_SIZE} bytes"
    REDIS_OK=true
  else
    echo "WARNING: Redis RDB copy failed, continuing without Redis"
  fi
else
  echo "  Skipping Redis (container not found)"
fi

# Archive everything
echo "Creating archive..."
tar -czf "${BACKUP_FILE}" -C "${TMPDIR}" .

BACKUP_SIZE=$(du -h "${BACKUP_FILE}" | cut -f1)
ARCHIVE_BYTES=$(stat -c%s "${BACKUP_FILE}")
echo "Backup created: ${BACKUP_FILE} (${BACKUP_SIZE})"

# Verify the archive
echo "Verifying backup archive..."
if ! gzip -t "${BACKUP_FILE}" 2>/dev/null; then
  echo "FATAL: Backup archive gzip integrity check failed"
  exit 1
fi

VERIFY_TMP=$(mktemp -d)
trap 'rm -rf ${TMPDIR} ${VERIFY_TMP}' EXIT
if ! tar -xzf "${BACKUP_FILE}" -C "${VERIFY_TMP}" 2>/dev/null; then
  echo "FATAL: Cannot extract backup archive"
  rm -rf "${VERIFY_TMP}"
  exit 1
fi

VERIFY_FAILED=false

if [ -f "${VERIFY_TMP}/postgres_dump.sql" ]; then
  HEAD_LINES=$(head -5 "${VERIFY_TMP}/postgres_dump.sql" 2>/dev/null || echo "")
  if echo "$HEAD_LINES" | grep -q "PostgreSQL database dump"; then
    echo "  Postgres dump: valid (${PG_DUMP_SIZE:-?} bytes)"
  else
    echo "  Postgres dump: INVALID HEADER"
    VERIFY_FAILED=true
  fi
else
  echo "  Postgres dump: MISSING from archive"
  VERIFY_FAILED=true
fi

if [ -f "${VERIFY_TMP}/redis_dump.rdb" ]; then
  RDB_HEADER=$(head -c 5 "${VERIFY_TMP}/redis_dump.rdb" | xxd -p 2>/dev/null || echo "")
  if [ "$RDB_HEADER" = "5245444953" ]; then
    echo "  Redis dump: valid"
  else
    echo "  Redis dump: INVALID RDB header"
    VERIFY_FAILED=true
  fi
elif [ "$REDIS_OK" = true ]; then
  echo "  Redis dump: MISSING from archive"
  VERIFY_FAILED=true
fi

rm -rf "${VERIFY_TMP}"
trap 'rm -rf ${TMPDIR}' EXIT

if [ "$VERIFY_FAILED" = true ]; then
  echo "FATAL: Backup verification failed — archive is corrupt"
  echo "BACKUP_FAILED $(date -u +%s)" > "${STATUS_FILE}"
  exit 1
fi
echo "Backup verification: passed"

# Clean up old backups (keep last 14 days)
find "${BACKUP_DIR}" -name "convox_backup_*.tar.gz" -mtime +14 -delete

# Optionally upload to S3
if [ "${1:-}" = "s3" ] && [ -n "${S3_BACKUP_BUCKET:-}" ]; then
  echo "Uploading to S3..."
  if aws s3 cp "${BACKUP_FILE}" "s3://${S3_BACKUP_BUCKET}/backups/${TIMESTAMP}/" \
    --endpoint-url "${S3_ENDPOINT:-}" \
    --region "${S3_REGION:-us-east-1}"; then
    S3_FILE="s3://${S3_BACKUP_BUCKET}/backups/${TIMESTAMP}/convox_backup_${TIMESTAMP}.tar.gz"
    S3_SIZE=$(aws s3 ls "${S3_FILE}" \
      --endpoint-url "${S3_ENDPOINT:-}" \
      --region "${S3_REGION:-us-east-1}" \
      2>/dev/null | awk '{print $3}')
    if [ "${S3_SIZE:-0}" -eq "$ARCHIVE_BYTES" ]; then
      echo "  S3 upload verified (${S3_SIZE} bytes matches local)"
    else
      echo "  WARNING: S3 size mismatch (local=${ARCHIVE_BYTES}, remote=${S3_SIZE:-unknown})"
    fi
  else
    echo "WARNING: S3 upload failed"
  fi
fi

echo "Backup complete."
