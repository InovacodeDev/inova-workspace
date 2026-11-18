#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

docker compose up -d --build

echo "Aguardando InovaMail em http://localhost:8788 ..."
for _ in $(seq 1 60); do
  if curl -sf http://localhost:8788/api/v1/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl -sf http://localhost:8788/api/v1/health >/dev/null 2>&1; then
  echo "Erro: InovaMail nao respondeu em http://localhost:8788"
  docker compose logs --tail=50 inovamail
  exit 1
fi

curl -sf http://localhost:8788/api/v1/me >/dev/null

echo "Aguardando InovaAdmin em http://localhost:8789 ..."
for _ in $(seq 1 60); do
  if curl -sf http://localhost:8789/api/v1/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl -sf http://localhost:8789/api/v1/health >/dev/null 2>&1; then
  echo "Erro: InovaAdmin nao respondeu em http://localhost:8789"
  docker compose logs --tail=50 inovaadmin
  exit 1
fi

if ! curl -sf http://localhost:8789/api/v1/me >/dev/null; then
  echo "Erro: InovaAdmin falhou ao verificar /api/v1/me"
  docker compose logs --tail=50 inovaadmin
  exit 1
fi

echo "Aguardando InovaDocs em http://localhost:8790 ..."
for _ in $(seq 1 60); do
  if curl -sf http://localhost:8790/api/v1/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl -sf http://localhost:8790/api/v1/health >/dev/null 2>&1; then
  echo "Erro: InovaDocs nao respondeu em http://localhost:8790"
  docker compose logs --tail=50 inovadocs
  exit 1
fi

if ! curl -sf http://localhost:8790/api/v1/me >/dev/null; then
  echo "Erro: InovaDocs falhou ao verificar /api/v1/me"
  docker compose logs --tail=50 inovadocs
  exit 1
fi

echo "Aguardando InovaKanban em http://localhost:8791 ..."
for _ in $(seq 1 60); do
  if curl -sf http://localhost:8791/api/v1/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl -sf http://localhost:8791/api/v1/health >/dev/null 2>&1; then
  echo "Erro: InovaKanban nao respondeu em http://localhost:8791"
  docker compose logs --tail=50 inovakanban
  exit 1
fi

if ! curl -sf http://localhost:8791/api/v1/me >/dev/null; then
  echo "Erro: InovaKanban falhou ao verificar /api/v1/me"
  docker compose logs --tail=50 inovakanban
  exit 1
fi

echo ""
echo "Ambiente local rodando em Docker (Cloudflare local):"
echo "  InovaMail UI:    http://localhost:8788"
echo "  InovaMail API:   http://localhost:8788/api/v1/health"
echo "  InovaAdmin UI:   http://localhost:8789"
echo "  InovaAdmin API:  http://localhost:8789/api/v1/health"
echo "  InovaDocs UI:    http://localhost:8790"
echo "  InovaDocs API:   http://localhost:8790/api/v1/health"
echo "  InovaKanban UI:  http://localhost:8791"
echo "  InovaKanban API: http://localhost:8791/api/v1/health"
echo "  Simular email:   pnpm run local:email"
echo "  Logs:            docker compose logs -f inovamail inovaadmin inovadocs inovakanban"
echo "  Parar:           docker compose down"
