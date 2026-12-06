#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONVOX_DIR="$(dirname "$SCRIPT_DIR")"

echo "=== CI Preflight ==="
echo ""

echo "=== Type Check (backend) ==="
(cd "$CONVOX_DIR/backend" && npx tsc --noEmit)
echo ""

echo "=== Type Check (frontend) ==="
(cd "$CONVOX_DIR/frontend" && npx tsc --noEmit)
echo ""

echo "=== Lint (backend) ==="
(cd "$CONVOX_DIR/backend" && npx eslint src/)
echo ""

echo "=== Lint (frontend) ==="
(cd "$CONVOX_DIR/frontend" && npx eslint src/)
echo ""

echo "=== Tests (backend) ==="
(cd "$CONVOX_DIR/backend" && npx vitest run)
echo ""

echo "=== Tests (frontend) ==="
(cd "$CONVOX_DIR/frontend" && npx vitest run)
echo ""

echo "=== Frontend Build ==="
(cd "$CONVOX_DIR/frontend" && npm run build)
echo ""

echo "=== Security Audit (backend, critical) ==="
(cd "$CONVOX_DIR/backend" && npm audit --audit-level=critical)
echo ""

echo "=== Security Audit (backend, high) ==="
(cd "$CONVOX_DIR/backend" && npm audit --audit-level=high || true)
echo ""

echo "=== Security Audit (frontend, critical) ==="
(cd "$CONVOX_DIR/frontend" && npm audit --audit-level=critical)
echo ""

echo "=== Security Audit (frontend, high) ==="
(cd "$CONVOX_DIR/frontend" && npm audit --audit-level=high || true)
echo ""

echo "=== All checks passed ==="
