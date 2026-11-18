# InovaWorkspace (`inovacode.dev`)

Workspace corporativo da Inovacode construído sobre Cloudflare Workers, D1 (`inovacode`), R2 (`inovamail-storage`), Email Routing e Cloudflare Access. Inclui o cliente de e-mail e agenda (`apps/mail`, Worker `inovamail`), o painel administrativo (`apps/admin`, Worker `inovaadmin`), a base de conhecimento (`apps/docs`, Worker `inovadocs`) e o gestor ágil de projetos e issues (`apps/kanban`, Worker `inovakanban`).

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

Acesse `http://localhost:8788` (InovaMail), `http://localhost:8789` (InovaAdmin), `http://localhost:8790` (InovaDocs) e `http://localhost:8791` (InovaKanban) no navegador.

## Setup Local sem Docker

```bash
pnpm install
pnpm cf-typegen
pnpm db:generate
cp apps/mail/.dev.vars.example apps/mail/.dev.vars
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

## Provisionamento na Cloudflare

Consulte os guias abaixo para provisionamento, migrações e publicação:

- `docs/superpowers/plans/runbook-d1-inovacode.md` — banco D1 `inovacode`, Cloudflare Zero Trust e deploy base.
- `docs/superpowers/plans/runbook-deploy-inovaadmin.md` — publicação do InovaAdmin (`apps/admin`).
- `docs/superpowers/plans/runbook-deploy-inovadocs.md` — publicação do InovaDocs (`apps/docs`).
- `docs/superpowers/plans/runbook-deploy-inovakanban.md` — publicação do InovaFlow (`apps/kanban`).
- `docs/superpowers/plans/runbook-mcp-ai-connectors.md` — configuração e conexão do servidor MCP, conectores de IA e vínculo GitHub no InovaFlow.
- `docs/superpowers/plans/runbook-github-integration.md` — configuração de conexões GitHub, vínculo de repositórios e sincronização de Issues e PRs no InovaFlow.

```bash
pnpm exec wrangler d1 create inovacode
pnpm exec wrangler r2 bucket create inovamail-storage
pnpm exec wrangler email routing enable inovacode.dev
pnpm exec wrangler secret put CF_ACCESS_AUD --cwd apps/mail
pnpm exec wrangler secret put CF_ACCESS_AUD --cwd apps/admin
pnpm exec wrangler secret put CF_ACCESS_AUD --cwd apps/docs
pnpm exec wrangler secret put CF_ACCESS_AUD --cwd apps/kanban
pnpm run deploy:all
```
