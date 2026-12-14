#!/bin/bash
# up.sh - ONLY supported way to (re)create the CT500 ConvoCX staging stack.
# The stack REQUIRES .env.staging (passwords); plain `docker compose up`
# silently empties them and crash-loops redis/postgres/backend.
# Usage: ./up.sh [compose args...]  (passes through, e.g. ./up.sh -d backend)
set -u
cd /opt/convox/docker || exit 1
exec docker compose --env-file .env.staging \
  --file docker-compose.prod.yml \
  --file docker-compose.staging.yml up "$@"
