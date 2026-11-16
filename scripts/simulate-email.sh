#!/usr/bin/env bash
set -euo pipefail

TO_ADDR="${1:-admin@inovacode.dev}"
FROM_ADDR="${2:-externo@example.com}"
MSG_ID="<$(date +%s)-$$@example.com>"

curl -sf http://localhost:8788/api/v1/me >/dev/null

RAW_EMAIL=$(cat <<EOF
From: Remetente Teste <${FROM_ADDR}>
To: <${TO_ADDR}>
Subject: Teste local InovaMail ($(date '+%H:%M:%S'))
Message-ID: ${MSG_ID}
Content-Type: text/plain; charset=utf-8

Mensagem recebida localmente via simulador do Cloudflare Email Routing.
EOF
)

curl -sfS -X POST "http://localhost:8788/cdn-cgi/local/email?from=${FROM_ADDR}&to=${TO_ADDR}" \
  -H 'Content-Type: message/rfc822' \
  --data-binary "$RAW_EMAIL"

echo ""
echo "Threads na caixa de entrada:"
curl -sf http://localhost:8788/api/v1/mail/threads
echo ""
