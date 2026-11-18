#!/usr/bin/env bash
set -euo pipefail

cd /app/apps/admin
pnpm exec vite build

exec npx wrangler dev \
  --ip 0.0.0.0 \
  --port 8789 \
  --persist-to /app/apps/workspace/.wrangler/state \
  --var LOCAL_DEV_AUTH:true \
  --var "LOCAL_DEV_USER_EMAIL:${LOCAL_DEV_USER_EMAIL:-admin@inovacode.dev}"
