#!/usr/bin/env bash
# ============================================
# ConvoCX Database Restore Script
# ============================================
# Restores PostgreSQL and Redis from a backup
# created by convox/scripts/backup.sh.
#
# Usage:
#   bash restore-convocx.sh                    # Restore from latest local backup
#   bash restore-convocx.sh <backup-file>      # Restore from specific backup file
#   bash restore-convocx.sh --dry-run          # Verify latest backup without restoring
#   bash restore-convocx.sh --dry-run <file>   # Verify specific backup without restoring
#
# Options:
#   --dry-run    Validate backup integrity without restoring
#   --force      Skip confirmation prompt (for automation)
#   --postgres-only   Restore only Postgres
#   --redis-only      Restore only Redis
# ============================================

set -euo pipefail

BACKUP_DIR="${CONVOX_BACKUP_DIR:-/opt/convox/backups/archives}"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info()  { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn()  { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }
log_step()  { echo -e "${BLUE}[STEP]${NC} $1"; }

DRY_RUN=false
FORCE=false
POSTGRES_ONLY=false
REDIS_ONLY=false
BACKUP_FILE=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run)
            DRY_RUN=true
            shift
            ;;
        --force)
            FORCE=true
            shift
            ;;
        --postgres-only)
            POSTGRES_ONLY=true
            shift
            ;;
        --redis-only)
            REDIS_ONLY=true
            shift
            ;;
        -*)
            log_error "Unknown option: $1"
            echo "Usage: bash restore-convocx.sh [--dry-run] [--force] [--postgres-only|--redis-only] [backup-file]"
            exit 1
            ;;
        *)
            BACKUP_FILE="$1"
            shift
            ;;
    esac
done

if [ "$POSTGRES_ONLY" = true ] && [ "$REDIS_ONLY" = true ]; then
    log_error "Cannot specify both --postgres-only and --redis-only"
    exit 1
fi

find_latest_backup() {
    ls -t "${BACKUP_DIR}"/convox_backup_*.tar.gz 2>/dev/null | head -1
}

if [ -z "$BACKUP_FILE" ]; then
    BACKUP_FILE=$(find_latest_backup)
    if [ -z "$BACKUP_FILE" ]; then
        log_error "No backups found in ${BACKUP_DIR}/"
        log_info "Expected files matching: convox_backup_*.tar.gz"
        exit 1
    fi
    log_info "Using latest backup: $(basename "$BACKUP_FILE")"
elif [ ! -f "$BACKUP_FILE" ]; then
    log_error "Backup file not found: $BACKUP_FILE"
    exit 1
fi

BACKUP_SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
log_info "Backup size: ${BACKUP_SIZE}"

verify_backup() {
    local backup="$1"
    log_step "Verifying backup archive integrity..."

    if ! gzip -t "$backup" 2>/dev/null; then
        log_error "Backup archive is corrupt or not a valid gzip file"
        return 1
    fi

    local contents
    contents=$(tar -tzf "$backup" 2>/dev/null) || {
        log_error "Cannot read backup archive contents"
        return 1
    }

    if echo "$contents" | grep -q "postgres_dump.sql"; then
        log_info "  Postgres dump: found (postgres_dump.sql)"
    else
        log_warn "  Postgres dump: MISSING"
    fi

    if echo "$contents" | grep -q "redis_dump.rdb"; then
        log_info "  Redis dump: found (redis_dump.rdb)"
    else
        log_warn "  Redis dump: MISSING"
    fi

    local tmpdir
    tmpdir=$(mktemp -d)
    trap "rm -rf $tmpdir" RETURN

    tar -xzf "$backup" -C "$tmpdir" || {
        log_error "Failed to extract backup archive"
        return 1
    }

    if [ -f "${tmpdir}/postgres_dump.sql" ]; then
        local head_lines
        head_lines=$(head -5 "${tmpdir}/postgres_dump.sql" 2>/dev/null || echo "")
        if echo "$head_lines" | grep -q "PostgreSQL database dump"; then
            local dump_size
            dump_size=$(wc -c < "${tmpdir}/postgres_dump.sql")
            log_info "  Postgres dump valid (${dump_size} bytes)"

            local create_count
            create_count=$(grep -c "CREATE TABLE" "${tmpdir}/postgres_dump.sql" 2>/dev/null || echo "0")
            local insert_count
            insert_count=$(grep -c "COPY " "${tmpdir}/postgres_dump.sql" 2>/dev/null || echo "0")
            log_info "  Tables in dump: ~${create_count}, data rows (COPY blocks): ~${insert_count}"
        else
            log_warn "  Postgres dump may be invalid (unexpected header)"
        fi
    fi

    if [ -f "${tmpdir}/redis_dump.rdb" ]; then
        local rdb_size
        rdb_size=$(wc -c < "${tmpdir}/redis_dump.rdb")
        local rdb_header
        rdb_header=$(head -c 5 "${tmpdir}/redis_dump.rdb" | xxd -p 2>/dev/null || echo "")
        if [ "$rdb_header" = "5245444953" ]; then
            log_info "  Redis dump valid (${rdb_size} bytes, RDB header OK)"
        else
            log_warn "  Redis dump may not be a valid RDB file (${rdb_size} bytes)"
        fi
    fi

    rm -rf "$tmpdir"
    trap - RETURN

    log_info "Backup verification complete."
    return 0
}

verify_backup "$BACKUP_FILE"

if [ "$DRY_RUN" = true ]; then
    echo ""
    log_info "Dry-run complete. Backup is valid. No data was modified."
    exit 0
fi

echo ""
echo "============================================"
log_warn "WARNING: This will OVERWRITE the current database and cache."
log_warn "Backup file: $(basename "$BACKUP_FILE")"
echo "============================================"

if ! docker ps --format '{{.Names}}' | grep -q "convox-postgres"; then
    log_error "PostgreSQL container (convox-postgres) is not running. Cannot restore."
    exit 1
fi

if [ "$FORCE" != true ]; then
    echo ""
    read -r -p "Type 'RESTORE' to confirm: " CONFIRM
    if [ "$CONFIRM" != "RESTORE" ]; then
        log_info "Restore aborted."
        exit 0
    fi
fi

TMPDIR=$(mktemp -d)
trap "rm -rf $TMPDIR" EXIT

log_step "Extracting backup archive..."
tar -xzf "$BACKUP_FILE" -C "$TMPDIR"

restore_postgres() {
    if [ ! -f "${TMPDIR}/postgres_dump.sql" ]; then
        log_warn "No Postgres dump found in backup, skipping database restore."
        return
    fi

    log_step "Restoring PostgreSQL..."

    PGPASS_FILE="${TMPDIR}/.pgpass"
    cat > "$PGPASS_FILE" << PGEOF
localhost:5432:${POSTGRES_DB:-convox}:${POSTGRES_USER:-convox}:${POSTGRES_PASSWORD}
PGEOF
    chmod 600 "$PGPASS_FILE"

    log_info "Dropping existing connections..."
    docker exec convox-postgres psql \
        -U "${POSTGRES_USER:-convox}" \
        -d postgres \
        -c "SELECT pg_terminate_backend(pg_stat_activity.pid)
            FROM pg_stat_activity
            WHERE pg_stat_activity.datname = '${POSTGRES_DB:-convox}'
              AND pid <> pg_backend_pid();" 2>/dev/null || true

    log_info "Dropping and recreating database..."
    docker exec convox-postgres dropdb \
        -U "${POSTGRES_USER:-convox}" \
        --if-exists \
        "${POSTGRES_DB:-convox}" 2>/dev/null || true

    docker exec convox-postgres createdb \
        -U "${POSTGRES_USER:-convox}" \
        -O "${POSTGRES_USER:-convox}" \
        "${POSTGRES_DB:-convox}"

    log_info "Loading SQL dump..."
    docker exec -i convox-postgres psql \
        -U "${POSTGRES_USER:-convox}" \
        -d "${POSTGRES_DB:-convox}" \
        < "${TMPDIR}/postgres_dump.sql"

    TABLE_COUNT=$(docker exec convox-postgres psql \
        -U "${POSTGRES_USER:-convox}" \
        -d "${POSTGRES_DB:-convox}" \
        -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';" 2>/dev/null || echo "?")

    log_info "PostgreSQL restore complete. Tables in public schema: ${TABLE_COUNT}"

    rm -f "$PGPASS_FILE"
}

restore_redis() {
    if [ ! -f "${TMPDIR}/redis_dump.rdb" ]; then
        log_warn "No Redis dump found in backup, skipping cache restore."
        return
    fi

    log_step "Restoring Redis..."

    local rdb_size
    rdb_size=$(wc -c < "${TMPDIR}/redis_dump.rdb")
    if [ "$rdb_size" -lt 10 ]; then
        log_warn "Redis dump is very small (${rdb_size} bytes), skipping."
        return
    fi

    log_info "Stopping Redis..."
    docker stop convox-redis 2>/dev/null || true

    log_info "Replacing Redis data file..."
    docker cp "${TMPDIR}/redis_dump.rdb" convox-redis:/data/dump.rdb

    log_info "Starting Redis..."
    docker start convox-redis 2>/dev/null || true

    sleep 3

    if docker exec convox-redis redis-cli --raw PING 2>/dev/null | grep -q "PONG"; then
        local key_count
        key_count=$(docker exec convox-redis redis-cli DBSIZE 2>/dev/null || echo "?")
        log_info "Redis restore complete. Keys in database: ${key_count}"
    else
        log_error "Redis did not come back healthy after restore."
    fi
}

if [ "$REDIS_ONLY" != true ]; then
    restore_postgres
fi

if [ "$POSTGRES_ONLY" != true ]; then
    restore_redis
fi

echo ""
log_info "============================================"
log_info "Restore complete."
log_info "============================================"
echo ""
log_info "Post-restore steps:"
log_info "  1. Run migrations if needed: docker exec convox-backend npm run migrate"
log_info "  2. Check backend health:      curl http://localhost:3001/api/health/live"
log_info "  3. Run health check:          bash scripts/healthcheck.sh"
