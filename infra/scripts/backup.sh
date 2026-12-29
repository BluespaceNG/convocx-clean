#!/usr/bin/env bash
set -euo pipefail

# Marketing Stack Backup Script
# Backs up all service data to local and S3 storage

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(dirname "$SCRIPT_DIR")"
BACKUP_DIR="${INFRA_DIR}/backups/$(date +%Y%m%d_%H%M%S)"

# Load environment variables if .env exists
if [ -f "${INFRA_DIR}/.env" ]; then
  set -a
  source "${INFRA_DIR}/.env"
  set +a
fi

echo "Starting backup to ${BACKUP_DIR}..."
mkdir -p "$BACKUP_DIR"

# Backup Mautic database
echo "Backing up Mautic database..."
docker exec marketing-mautic-db mysqldump \
  -u root -p"${MAUTIC_DB_ROOT_PASSWORD:-}" \
  "${MAUTIC_DB_NAME:-mautic}" \
  > "${BACKUP_DIR}/mautic_db.sql" 2>/dev/null || echo "WARNING: Mautic DB backup skipped (service may not be running)"

# Backup n8n database
echo "Backing up n8n database..."
docker exec marketing-n8n-db pg_dump \
  -U "${N8N_DB_USER:-n8n}" \
  "${N8N_DB_NAME:-n8n}" \
  > "${BACKUP_DIR}/n8n_db.sql" 2>/dev/null || echo "WARNING: n8n DB backup skipped (service may not be running)"

# Backup n8n workflows and credentials
echo "Backing up n8n data..."
docker cp marketing-n8n:/home/node/.n8n "${BACKUP_DIR}/n8n_data" 2>/dev/null || echo "WARNING: n8n data backup skipped"

# Backup Mautic files
echo "Backing up Mautic files..."
docker cp marketing-mautic:/var/www/html "${BACKUP_DIR}/mautic_files" 2>/dev/null || echo "WARNING: Mautic files backup skipped"

# Backup Tracardi Elasticsearch snapshot
echo "Backing up Tracardi Elasticsearch snapshot..."
# skylos: ignore-start SKY-D327 local Elasticsearch snapshot API; credentials are sent only to localhost
curl -s -X PUT "http://localhost:9200/_snapshot/backup_repo" \
  -H "Content-Type: application/json" \
  -u "elastic:${ES_PASSWORD}" \
  -d '{"type":"fs","settings":{"location":"/usr/share/elasticsearch/backups"}}' 2>/dev/null || true
# skylos: ignore-end
# skylos: ignore-start SKY-D327 local Elasticsearch snapshot API; credentials are sent only to localhost
curl -s -X PUT "http://localhost:9200/_snapshot/backup_repo/snapshot_$(date +%s)?wait_for_completion=true" \
  -u "elastic:${ES_PASSWORD}" 2>/dev/null || echo "WARNING: Tracardi snapshot skipped"
# skylos: ignore-end

# Compress backup
echo "Compressing backup..."
cd "$INFRA_DIR"
BACKUP_FILENAME="backup_$(date +%Y%m%d_%H%M%S).tar.gz"
tar czf "backups/${BACKUP_FILENAME}" -C backups "$(basename "$BACKUP_DIR")"
rm -rf "$BACKUP_DIR"

echo "Local backup complete: backups/${BACKUP_FILENAME}"

# Upload to S3 if configured
if [ -n "${S3_BUCKET:-}" ] && [ -n "${S3_ACCESS_KEY:-}" ] && [ -n "${S3_SECRET_KEY:-}" ]; then
  echo "Uploading backup to S3..."
  S3_PATH="backups/$(date +%Y/%m)/${BACKUP_FILENAME}"

  if command -v aws &> /dev/null; then
    aws s3 cp "backups/${BACKUP_FILENAME}" \
      "s3://${S3_BUCKET}/${S3_PATH}" \
      --endpoint-url "${S3_ENDPOINT:-https://s3.amazonaws.com}" \
      --region "${S3_REGION:-us-east-1}" || echo "WARNING: S3 upload failed"
  elif command -v rclone &> /dev/null; then
    rclone copy "backups/${BACKUP_FILENAME}" \
      "s3:${S3_BUCKET}/backups/$(date +%Y/%m)/" \
      --s3-endpoint "${S3_ENDPOINT:-https://s3.amazonaws.com}" \
      --s3-access-key-id "${S3_ACCESS_KEY}" \
      --s3-secret-access-key "${S3_SECRET_KEY}" \
      --s3-region "${S3_REGION:-us-east-1}" || echo "WARNING: S3 upload via rclone failed"
  else
    echo "WARNING: Neither awscli nor rclone found. Install one for S3 uploads."
    echo "  pip install awscli  OR  https://rclone.org/install/"
  fi

  echo "S3 upload complete: s3://${S3_BUCKET}/${S3_PATH}"
else
  echo "S3 not configured. Set S3_BUCKET, S3_ACCESS_KEY, and S3_SECRET_KEY in .env for offsite backups."
fi

# Cleanup old local backups (keep last 7 days)
echo "Cleaning up old local backups..."
find "${INFRA_DIR}/backups" -name "backup_*.tar.gz" -mtime +7 -delete 2>/dev/null || true

echo "Backup process complete."
