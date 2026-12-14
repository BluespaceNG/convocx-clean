#!/usr/bin/env bash
# ConvoCX - Development setup script
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CONVOX_DIR="$(dirname "$SCRIPT_DIR")"

echo "=== ConvoCX Setup ==="
echo ""

# Check prerequisites
command -v node >/dev/null 2>&1 || { echo "Error: node is required"; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "Error: docker is required"; exit 1; }

# Create .env if not exists
if [ ! -f "${CONVOX_DIR}/.env" ]; then
  echo "Creating .env from template..."
  cp "${CONVOX_DIR}/.env.example" "${CONVOX_DIR}/.env"
  echo "  Edit convox/.env with your configuration values."
fi

# Install backend dependencies
echo "Installing backend dependencies..."
(cd "${CONVOX_DIR}/backend" && npm install)

# Install frontend dependencies
echo "Installing frontend dependencies..."
(cd "${CONVOX_DIR}/frontend-astryx" && npm install)

# Start dev infrastructure
echo ""
echo "Starting development databases..."
docker compose -f "${CONVOX_DIR}/docker/docker-compose.yml" up -d postgres redis

echo ""
echo "Setup complete."
echo ""
echo "Start development:"
echo "  cd convox/backend && npm run dev"
echo "  cd convox/frontend-astryx && npm run dev"
echo ""
echo "Start full Docker stack:"
echo "  docker compose -f convox/docker/docker-compose.yml up -d"
