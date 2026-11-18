#!/usr/bin/env bash
set -euo pipefail

cd /app/apps/kanban
pnpm exec vite build

exec npx wrangler dev \
  --ip 0.0.0.0 \
  --port 8791 \
  --persist-to /app/apps/mail/.wrangler/state \
  --var LOCAL_DEV_AUTH:true \
  --var "LOCAL_DEV_USER_EMAIL:${LOCAL_DEV_USER_EMAIL:-admin@inovacode.dev}"
