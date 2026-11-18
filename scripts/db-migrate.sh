#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

MODE="${1:---local}"

pnpm --filter @inovamail/db run db:generate

case "$MODE" in
  --local|local)
    printf 'y\n' | pnpm --filter @inovamail/webmail exec wrangler d1 migrations apply inovacode --local
    ;;
  --remote|remote)
    printf 'y\n' | pnpm --filter @inovamail/webmail exec wrangler d1 migrations apply inovacode --remote
    ;;
  --all|all)
    printf 'y\n' | pnpm --filter @inovamail/webmail exec wrangler d1 migrations apply inovacode --local
    printf 'y\n' | pnpm --filter @inovamail/webmail exec wrangler d1 migrations apply inovacode --remote
    ;;
  *)
    echo "Uso: pnpm run db:migrate [--local|--remote|--all]"
    exit 1
    ;;
esac
