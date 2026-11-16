#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

docker compose up -d --build

echo "Aguardando Worker local em http://localhost:8788 ..."
for _ in $(seq 1 40); do
  if curl -sf http://localhost:8788/api/v1/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl -sf http://localhost:8788/api/v1/health >/dev/null 2>&1; then
  echo "Erro: servidor nao respondeu em http://localhost:8788"
  docker compose logs --tail=50 inovamail
  exit 1
fi

curl -sf http://localhost:8788/api/v1/me >/dev/null

echo ""
echo "InovaMail rodando em Docker (Cloudflare local):"
echo "  Web UI:        http://localhost:8788"
echo "  Health:        http://localhost:8788/api/v1/health"
echo "  Simular email: pnpm run local:email"
echo "  Logs:          docker compose logs -f inovamail"
echo "  Parar:         docker compose down"
