#!/usr/bin/env bash
# ================================================
# ConvoCX — plaintext-secret scan (CON-835, FR-10.1)
# ================================================
# Fails if a file tracked in git contains a real secret pattern or a stray
# .env / secrets file. Runs in CI on every push/PR so plaintext secrets can
# never be committed. See .github/workflows/ci.yml (scan-secrets job).
# ================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; NC='\033[0m'
fail() { echo -e "${RED}[FAIL]${NC} $1"; FAILED=1; }
pass() { echo -e "${GREEN}[PASS]${NC} $1"; }

FAILED=0
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || echo '.')"
cd "$REPO_ROOT"

echo "--- Scan 1: git-tracked .env / secrets files ---"
TRACKED_ENV=$(git ls-files | grep -E '(^|/)\.env$|(^|/)secrets/' || true)
if [ -n "$TRACKED_ENV" ]; then
  fail "Tracked plaintext env/secret files:\n$TRACKED_ENV"
else
  pass "No tracked .env or secrets/ files"
fi

echo "--- Scan 2: real secret patterns in tracked files (excluding examples) ---"
# High-confidence markers: live keys, private key headers, real-looking JWTs.
MATCHES=$(git grep -l -E \
  'sk_live_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|-----BEGIN (RSA|OPENSSH|EC) PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}' \
  -- ':!*.example' ':!*.test.*' ':!docs/**' ':!*.md' 2>/dev/null || true)

if [ -n "$MATCHES" ]; then
  fail "Possible plaintext secrets:\n$MATCHES"
else
  pass "No live-key / private-key / JWT patterns in source"
fi

echo "--- Scan 3: local .env / secrets are gitignored (never committed) ---"
for p in "${REPO_ROOT}/.env" "${REPO_ROOT}/convox/.env" "${REPO_ROOT}/secrets" "${REPO_ROOT}/convox/secrets"; do
  if [ -e "$p" ]; then
    if git check-ignore -q "$p" 2>/dev/null; then
      pass "Local $p present but gitignored (safe)"
    else
      fail "Local $p is NOT gitignored — a future commit could leak it"
    fi
  fi
done
[ "$FAILED" = "1" ] || pass "No un-ignored .env/secrets in repo tree"

echo ""
if [ "$FAILED" = "1" ]; then
  echo -e "${RED}Secret scan FAILED. Fix and re-commit.${NC}"
  exit 1
fi
echo -e "${GREEN}Secret scan passed.${NC}"