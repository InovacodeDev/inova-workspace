#!/usr/bin/env bash
set -euo pipefail

cd /app/apps/workspace
pnpm exec vite build
printf 'y\n' | npx wrangler d1 migrations apply inovacode --local

exec npx wrangler dev \
  --ip 0.0.0.0 \
  --port 8788 \
  --var LOCAL_DEV_AUTH:true \
  --var "LOCAL_DEV_USER_EMAIL:${LOCAL_DEV_USER_EMAIL:-admin@inovacode.dev}"
