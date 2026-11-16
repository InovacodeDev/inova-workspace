# InovaMail (`inovacode.dev`)

Workspace corporativo da NovaCode construído sobre Cloudflare Workers (plano gratuito), D1, R2, Email Routing e Cloudflare Access. Nesta fase inicial, o envio de e-mails está bloqueado e o sistema opera focado em **recebimento**.

## Pré-requisitos

1. Node.js 22+ e `pnpm` 10+.
2. Conta Cloudflare (funciona no plano **Workers Free** para recebimento, D1 e R2).
3. Domínio `inovacode.dev` gerenciado no DNS da mesma conta Cloudflare.

## Configuração de SSO (Cloudflare Access)

`CUIDADO:` Não use **One-time PIN** enviado para `@inovacode.dev` como único método de login no Cloudflare Access. O usuário não conseguirá ler o código antes de autenticar.

Configure um provedor externo no **Cloudflare Zero Trust → Settings → Authentication**:

1. Adicione **GitHub** (organização NovaCode) ou **Google** como método de login.
2. Crie uma aplicação **Self-hosted** no Access apontando para `mail.inovacode.dev`.
3. Copie o **Application Audience (AUD) Tag** e o **Team Domain** (`https://<team>.cloudflareaccess.com`).

## Setup Local com Docker (Simulação Cloudflare)

Inicia `workerd`, D1, R2, Static Assets e simulador de Email Routing em container Linux:

```bash
pnpm run local:docker
```

Envie um e-mail de teste para a caixa local (`admin@inovacode.dev`):

```bash
pnpm run local:email
```

Acesse `http://localhost:8787` no navegador para abrir a interface web.

## Setup Local sem Docker

```bash
pnpm install
pnpm cf-typegen
pnpm db:generate
cp apps/workspace/.dev.vars.example apps/workspace/.dev.vars
pnpm dev
```

## Comandos de Verificação

```bash
pnpm run typecheck
pnpm run lint
pnpm run test
pnpm run format:check
pnpm run build
```

## Provisionamento na Cloudflare (Recebimento)

```bash
npx wrangler d1 create inovamail-db
npx wrangler r2 bucket create inovamail-storage
npx wrangler email routing enable inovacode.dev
npx wrangler secret put CF_ACCESS_AUD --cwd apps/workspace
pnpm --filter @inovamail/workspace deploy
```
