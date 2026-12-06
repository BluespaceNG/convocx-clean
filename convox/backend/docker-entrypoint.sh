#!/bin/sh
set -e

if [ -S /var/run/docker.sock ]; then
  DOCKER_GID=$(stat -c '%g' /var/run/docker.sock 2>/dev/null || true)
  if [ -n "$DOCKER_GID" ] && [ "$DOCKER_GID" != "0" ]; then
    addgroup -g "$DOCKER_GID" docker-sock 2>/dev/null || true
    addgroup convox docker-sock 2>/dev/null || true
  fi
fi

exec su -s /bin/sh -c '
  set -e
  if [ -z "${AUTO_MIGRATE:-}" ] || [ "$AUTO_MIGRATE" != "0" ]; then
    echo "Running database migrations..."
    node /app/dist/db/migrate.js
  fi
  exec node /app/dist/index.js
' convox
