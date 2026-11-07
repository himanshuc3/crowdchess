#!/bin/sh
# Applies any pending database migrations, then starts the command given (the API).
# `migrate deploy` is safe to run on every start and from several containers at once
# (Prisma takes a lock), and never prompts.
set -e
cd /app
echo "[entrypoint] applying database migrations"
pnpm --filter @crowdchess/database exec prisma migrate deploy
# Start from the API package: the SWC loader is resolved from the working directory.
cd /app/apps/api
exec "$@"
