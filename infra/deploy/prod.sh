#!/usr/bin/env sh
# Docker Compose with the production overrides and .env.prod. Run from anywhere; arguments go to
# `docker compose`, e.g.:
#   ./infra/deploy/prod.sh up -d --build
#   ./infra/deploy/prod.sh ps
#   ./infra/deploy/prod.sh logs -f api
set -eu
cd "$(dirname "$0")/../.."
if [ ! -f .env.prod ]; then
  echo "Missing .env.prod: copy .env.prod.example and fill it in (see docs/DEPLOY.md)." >&2
  exit 1
fi
exec docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env.prod "$@"
