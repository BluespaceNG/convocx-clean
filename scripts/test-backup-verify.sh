#!/usr/bin/env bash
set -euo pipefail

PASS=0
FAIL=0

pass() { echo "  PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL + 1)); }

TMPDIR=$(mktemp -d)
trap 'rm -rf ${TMPDIR}' EXIT

echo "=== Backup Verification Tests ==="
echo ""

# --- Test 1: Valid archive ---
echo "Test 1: Valid archive with correct PG dump + Redis RDB"

mkdir -p "${TMPDIR}/test1"
echo "-- PostgreSQL database dump --" > "${TMPDIR}/test1/postgres_dump.sql"
echo "CREATE TABLE users (id int);" >> "${TMPDIR}/test1/postgres_dump.sql"
printf '\x52\x45\x44\x49\x53' > "${TMPDIR}/test1/redis_dump.rdb"  # REDIS magic
echo "SOME_CONTENT" >> "${TMPDIR}/test1/redis_dump.rdb"

tar -czf "${TMPDIR}/test1.tar.gz" -C "${TMPDIR}/test1" .

if gzip -t "${TMPDIR}/test1.tar.gz" 2>/dev/null; then
  pass "gzip integrity"
else
  fail "gzip integrity"
fi

CONTENTS=$(tar -tzf "${TMPDIR}/test1.tar.gz" 2>/dev/null)
if echo "$CONTENTS" | grep -q "postgres_dump.sql"; then
  pass "contains postgres_dump.sql"
else
  fail "contains postgres_dump.sql"
fi

if echo "$CONTENTS" | grep -q "redis_dump.rdb"; then
  pass "contains redis_dump.rdb"
else
  fail "contains redis_dump.rdb"
fi

EXTRACT_DIR=$(mktemp -d)
tar -xzf "${TMPDIR}/test1.tar.gz" -C "${EXTRACT_DIR}"
HEAD_LINES=$(head -5 "${EXTRACT_DIR}/postgres_dump.sql")
if echo "$HEAD_LINES" | grep -q "PostgreSQL database dump"; then
  pass "PG dump has valid header"
else
  fail "PG dump has valid header (got: $HEAD_LINES)"
fi

RDB_HEADER=$(head -c 5 "${EXTRACT_DIR}/redis_dump.rdb" | xxd -p)
if [ "$RDB_HEADER" = "5245444953" ]; then
  pass "Redis RDB has valid magic bytes"
else
  fail "Redis RDB has valid magic bytes (got: $RDB_HEADER)"
fi
rm -rf "${EXTRACT_DIR}"

echo ""

# --- Test 2: Corrupt gzip (not a real tar.gz) ---
echo "Test 2: Corrupt archive (plain text file)"

echo "not a real archive" > "${TMPDIR}/test2.tar.gz"
rm -f "${TMPDIR}/test2.tar.gz"
echo "not a real archive" > "${TMPDIR}/test2.tar.gz"

if gzip -t "${TMPDIR}/test2.tar.gz" 2>/dev/null; then
  fail "corrupt gzip should fail gzip -t"
else
  pass "corrupt gzip correctly fails gzip -t"
fi

echo ""

# --- Test 3: Missing postgres_dump.sql ---
echo "Test 3: Archive missing postgres_dump.sql"

mkdir -p "${TMPDIR}/test3"
printf '\x52\x45\x44\x49\x53' > "${TMPDIR}/test3/redis_dump.rdb"
tar -czf "${TMPDIR}/test3.tar.gz" -C "${TMPDIR}/test3" .

EXTRACT_DIR3=$(mktemp -d)
tar -xzf "${TMPDIR}/test3.tar.gz" -C "${EXTRACT_DIR3}"
if [ -f "${EXTRACT_DIR3}/postgres_dump.sql" ]; then
  fail "missing PG dump should not exist"
else
  pass "missing postgres_dump.sql correctly detected"
fi
rm -rf "${EXTRACT_DIR3}"

echo ""

# --- Test 4: Invalid PG dump header ---
echo "Test 4: Postgres dump with invalid header"

mkdir -p "${TMPDIR}/test4"
echo "This is not a Postgres dump" > "${TMPDIR}/test4/postgres_dump.sql"
printf '\x52\x45\x44\x49\x53' > "${TMPDIR}/test4/redis_dump.rdb"
tar -czf "${TMPDIR}/test4.tar.gz" -C "${TMPDIR}/test4" .

EXTRACT_DIR4=$(mktemp -d)
tar -xzf "${TMPDIR}/test4.tar.gz" -C "${EXTRACT_DIR4}"
HEAD_LINES4=$(head -5 "${EXTRACT_DIR4}/postgres_dump.sql")
if echo "$HEAD_LINES4" | grep -q "PostgreSQL database dump"; then
  fail "invalid PG header should not match"
else
  pass "invalid PG header correctly flagged"
fi
rm -rf "${EXTRACT_DIR4}"

echo ""

# --- Test 5: Invalid Redis RDB magic ---
echo "Test 5: Redis dump with invalid magic bytes"

mkdir -p "${TMPDIR}/test5"
echo "-- PostgreSQL database dump --" > "${TMPDIR}/test5/postgres_dump.sql"
echo "not a real rdb file" > "${TMPDIR}/test5/redis_dump.rdb"
tar -czf "${TMPDIR}/test5.tar.gz" -C "${TMPDIR}/test5" .

EXTRACT_DIR5=$(mktemp -d)
tar -xzf "${TMPDIR}/test5.tar.gz" -C "${EXTRACT_DIR5}"
RDB_HEADER5=$(head -c 5 "${EXTRACT_DIR5}/redis_dump.rdb" | xxd -p)
if [ "$RDB_HEADER5" = "5245444953" ]; then
  fail "invalid RDB magic should not match"
else
  pass "invalid RDB magic correctly flagged (got: $RDB_HEADER5)"
fi
rm -rf "${EXTRACT_DIR5}"

echo ""

# --- Test 6: Archive contents list (tar -tzf) ---
echo "Test 6: Archive contains exactly expected files"

mkdir -p "${TMPDIR}/test6"
echo "-- PostgreSQL database dump --" > "${TMPDIR}/test6/postgres_dump.sql"
printf '\x52\x45\x44\x49\x53' > "${TMPDIR}/test6/redis_dump.rdb"
tar -czf "${TMPDIR}/test6.tar.gz" -C "${TMPDIR}/test6" .

ARCHIVE_FILES=$(tar -tzf "${TMPDIR}/test6.tar.gz" 2>/dev/null)
if echo "$ARCHIVE_FILES" | grep -q "postgres_dump.sql" && echo "$ARCHIVE_FILES" | grep -q "redis_dump.rdb"; then
  pass "archive contains both expected files"
else
  fail "archive contains both expected files (got: $ARCHIVE_FILES)"
fi

echo ""
echo "============================================"
echo "Results: ${PASS} passed, ${FAIL} failed"
echo "============================================"

if [ "$FAIL" -gt 0 ]; then
  exit 1
fi

echo "All tests passed."
