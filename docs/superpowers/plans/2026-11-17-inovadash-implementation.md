# InovaDash (`admin.inovacode.dev`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Criar o dashboard administrativo **InovaDash** (`apps/admin` em `admin.inovacode.dev`) e migrar o banco D1 para o banco compartilhado `inovacode`, cobrindo contas, caixas compartilhadas, SSO/OIDC, métricas, feature flags e auditoria.

**Architecture:** Um novo Worker Cloudflare em `apps/admin` serve a SPA administrativa e APIs `/api/v1/admin/*`, compartilhando o banco Cloudflare D1 `inovacode` e o bucket R2 `inovamail-storage` com `apps/workspace`. Ambos os apps importam schema de `@inovamail/db`, helpers criptográficos/Access de `@inovamail/auth` e bloqueiam qualquer usuário sem `role === 'admin'` e `status === 'active'`.

**Tech Stack:** Cloudflare Workers, Cloudflare D1, Cloudflare R2, Cloudflare Access, Hono, Drizzle ORM, React 19, Vite, Tailwind CSS v4, Zod, `@phosphor-icons/react`, `node:test`.

**Spec:** [2026-11-17-inovadash-architecture.md](file:///Users/titorm/Inovacode/inova-mail/docs/superpowers/specs/2026-11-17-inovadash-architecture.md)

## Global Constraints

- Gerenciador de pacotes: `pnpm` (nunca usar `npm` ou `yarn`).
- TypeScript estrito: proibido `any`, `@ts-ignore`, `@ts-expect-error`; ESLint com `--max-warnings 0`.
- Regras React: zero `setState` síncrono dentro de `useEffect` (usar `queueMicrotask` ou callbacks); apenas function components; ícones exclusivamente via `@phosphor-icons/react`.
- Comentários: zero comentários explicativos ou docblocks em código novo (apenas tags `REGEX:`, `ALGORITHM:`, `NOTE:` quando necessário).
- Arquivos `.env*`: intocáveis; criar apenas `.dev.vars.example`.
- Auto-provisionamento proibido em `apps/admin`: conta inexistente ou desativada nunca recebe perfil admin automaticamente.

## Review Focus

- Usuário com JWT válido do Cloudflare Access e `role: 'member'` ou `status: 'disabled'` tentando acessar `admin.inovacode.dev/api/v1/admin/*`: deve receber `403` e evento `failure` em `audit_logs`, nunca `200` nem auto-promoção para `admin`.
- Último administrador ativo tentando rebaixar seu próprio `role` para `'member'` ou desativar a própria conta: operação bloqueada com `400` para evitar lockout total do workspace.
- Criação de caixa compartilhada (`mailboxes.type = 'shared'`) com endereço igual ao de uma conta pessoal existente ou fora de `@inovacode.dev`: deve retornar `409` ou `400` sem sobrescrever a caixa pessoal.
- Perda ou duplicação de registros ao migrar do D1 `inovamail-db` para `inovacode`: verificação de contagem por tabela (`users`, `mailboxes`, `messages`, `oidc_clients`, `passkeys`) antes e depois do switch em `wrangler.jsonc`.
- Remoção de `oidc_clients` ou alteração de `app_features`: sempre gravar registro em `audit_logs` com identificador do ator e alvo sem vazar segredos (`clientSecret`, `passwordHash`, tokens).

---

### Task 1: Schema D1 estendido, auditoria e feature flags em `@inovamail/db`

**Files:**
- Modify: `packages/db/src/schema.ts`
- Modify: `packages/db/src/index.ts`
- Create: `packages/db/src/audit.ts`
- Create: `packages/db/src/features.ts`
- Test: `packages/db/src/index.test.ts`
- Migration: `packages/db/drizzle/migrations/` (centralizar `0000`–`0002` + gerar `0003`)

**Interfaces:**
- Produces em `@inovamail/db`:
  - Tabelas `auditLogs`, `appFeatures`, `userAppAccess` exportadas em `schema.ts`.
  - `recordAuditLog(db: AppDb, entry: AuditLogInput): Promise<void>` em `audit.ts`.
  - `listEffectiveFeaturesForUser(db: AppDb, userId: string): Promise<EffectiveFeature[]>` em `features.ts`.

- [ ] **Step 1: Escrever teste falhando para `audit_logs` e resolução de feature flags por usuário**

Em `packages/db/src/index.test.ts`, validar `buildAuditLogRecord` (mascarando campos sensíveis) e `mergeFeatureAccess` (override de `userAppAccess` sobrescrevendo `enabledGlobally` de `appFeatures`).

- [ ] **Step 2: Rodar teste e confirmar falha**

Run: `pnpm --filter @inovamail/db test`
Expected: FAIL porque `recordAuditLog` e `mergeFeatureAccess` ainda não existem.

- [ ] **Step 3: Atualizar `packages/db/src/schema.ts` e implementar `audit.ts` e `features.ts`**

Adicionar tabelas `auditLogs`, `appFeatures` e `userAppAccess`, seed padrão de `appFeatures` (`mail`, `calendar`, `drive`, `sso`, `dash`) via migração `0003`, e helpers puros + queries Drizzle em `audit.ts` e `features.ts`.

- [ ] **Step 4: Consolidar diretório de migrações em `packages/db/drizzle/migrations`**

Mover as migrações `0000`–`0002` de `apps/workspace/drizzle/migrations` para `packages/db/drizzle/migrations`, atualizar `packages/db/drizzle.config.ts` e gerar a migração `0003_*.sql`.

- [ ] **Step 5: Rodar typecheck e testes de `@inovamail/db`**

Run: `pnpm --filter @inovamail/db typecheck && pnpm --filter @inovamail/db test`
Expected: PASS com 0 erros.

- [ ] **Step 6: Commit**

```bash
git add packages/db apps/workspace/drizzle
git commit -m "feat(db): add audit_logs and feature flags schema with shared migrations"
```

---

### Task 2: Helper de autorização estrita de administrador em `@inovamail/auth`

**Files:**
- Create: `packages/auth/src/adminGuard.ts`
- Modify: `packages/auth/src/index.ts`
- Test: `packages/auth/src/index.test.ts`

**Interfaces:**
- Consumes: `AccessIdentity` de `@inovamail/auth`.
- Produces: `assertAdminUser(user: { id: string; email: string; role: string; status: string } | null | undefined): asserts user is { id: string; email: string; role: 'admin'; status: 'active' }` lançando `AdminAuthError` (`403` quando `role !== 'admin'` ou `status !== 'active'`, `401` quando ausente).

- [ ] **Step 1: Escrever testes unitários falhando para `assertAdminUser`**

Cobrir: usuário ausente (`401`), usuário `member` (`403`), usuário `admin` porém `disabled` ou `pending` (`403`), e usuário `admin` + `active` (aprovado).

- [ ] **Step 2: Rodar teste para confirmar falha**

Run: `pnpm --filter @inovamail/auth test`
Expected: FAIL (`assertAdminUser` não encontrado).

- [ ] **Step 3: Implementar `adminGuard.ts` e exportar em `packages/auth/src/index.ts`**

Implementar `AdminAuthError` com campo numérico `status` (`401` | `403`) e função `assertAdminUser`.

- [ ] **Step 4: Rodar typecheck e testes de `@inovamail/auth`**

Run: `pnpm --filter @inovamail/auth typecheck && pnpm --filter @inovamail/auth test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/auth
git commit -m "feat(auth): add strict active admin assertion helper"
```

---

### Task 3: Estrutura de migração do banco Cloudflare D1 (`inovamail-db` → `inovacode`) e `apps/workspace`

**Files:**
- Modify: `apps/workspace/wrangler.jsonc`
- Modify: `apps/workspace/src/server/provisioning.ts`
- Create: `docs/superpowers/plans/runbook-d1-inovacode.md`

**Interfaces:**
- Atualiza `"database_name": "inovacode"`, `"migrations_dir": "../../packages/db/drizzle/migrations"` e `"database_id"` em `apps/workspace/wrangler.jsonc` mantendo binding `"DB"`.

- [ ] **Step 1: Atualizar `apps/workspace/wrangler.jsonc` e `provisioning.ts`**

Apontar `migrations_dir` para `../../packages/db/drizzle/migrations`. Garantir que `ensureProvisionedUser` inicializa registros em `userAppAccess` somente quando necessário e nunca promove conta secundária a `admin`.

- [ ] **Step 2: Documentar procedimento operacional de migração D1 remota sem perda de dados**

Registrar em `docs/superpowers/plans/runbook-d1-inovacode.md` a sequência exata:
1. `wrangler d1 export inovamail-db --remote --output=./backup-inovamail-db.sql`
2. `wrangler d1 create inovacode` e anotar novo `database_id`
3. `wrangler d1 execute inovacode --remote --file=./backup-inovamail-db.sql`
4. `wrangler d1 migrations apply inovacode --remote`
5. Conferir `SELECT COUNT(*)` em `users`, `mailboxes`, `messages`, `oidc_clients`, `passkeys` antes de publicar ambos os Workers.

- [ ] **Step 3: Validar build e typecheck do workspace**

Run: `pnpm --filter @inovamail/workspace typecheck && pnpm --filter @inovamail/workspace test`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/workspace/wrangler.jsonc apps/workspace/src/server/provisioning.ts docs/superpowers/plans/runbook-d1-inovacode.md
git commit -m "chore(db): switch workspace wrangler config to shared migrations and inovacode D1 runbook"
```

---

### Task 4: Scaffold do Worker e API do InovaDash (`apps/admin`)

**Files:**
- Create: `apps/admin/package.json`
- Create: `apps/admin/tsconfig.json`
- Create: `apps/admin/vite.config.ts`
- Create: `apps/admin/wrangler.jsonc`
- Create: `apps/admin/.dev.vars.example`
- Create: `apps/admin/src/worker.ts`
- Create: `apps/admin/src/server/types.ts`
- Create: `apps/admin/src/server/authMiddleware.ts`
- Create: `apps/admin/src/server/routes-overview.ts`
- Create: `apps/admin/src/server/routes-accounts.ts`
- Create: `apps/admin/src/server/routes-mailboxes.ts`
- Create: `apps/admin/src/server/routes-features.ts`
- Create: `apps/admin/src/server/routes-audit.ts`
- Test: `apps/admin/src/worker.test.ts`

**Interfaces:**
- Consumes: `@inovamail/db`, `@inovamail/auth`, `@inovamail/mail`.
- Produces endpoints JSON protegidos sob `/api/v1/*`:
  - `GET /api/v1/health` (público, retorna `{ ok: true, app: 'inovadash' }`)
  - `GET /api/v1/me` (admin logado)
  - `GET /api/v1/overview` (totais de usuários, sessões, armazenamento D1/R2 por usuário, tráfego 7/30 dias)
  - `GET/POST/PATCH /api/v1/accounts*`, `POST /api/v1/accounts/:id/regenerate-token`, `DELETE /api/v1/accounts/:id/sessions`
  - `GET/POST/PATCH/DELETE /api/v1/shared-mailboxes*` e `/api/v1/shared-mailboxes/:id/members*`
  - `GET/POST/DELETE /api/v1/oidc-clients*`
  - `GET/PATCH /api/v1/features*` e `PUT /api/v1/accounts/:id/features/:key`
  - `GET /api/v1/audit-logs?action=&actor=&status=&limit=&before=`

- [ ] **Step 1: Escrever testes falhando em `apps/admin/src/worker.test.ts`**

Testar:
1. Ausência de `CF_ACCESS_AUD` fora de localhost retorna `500`.
2. Acesso sem token retorna `401`.
3. Usuário válido com `role: 'member'` retorna `403` e grava evento `failure` em `audit_logs`.
4. Admin tentando remover o próprio papel admin quando é o último admin retorna `400`.
5. Criação de caixa compartilhada duplicando e-mail pessoal existente retorna `409`.

- [ ] **Step 2: Rodar testes para confirmar falha inicial**

Run: `pnpm --filter @inovamail/admin test`
Expected: FAIL.

- [ ] **Step 3: Criar scaffold do pacote `apps/admin` e middleware de segurança (`authMiddleware.ts`)**

Configurar `wrangler.jsonc` (`"name": "inovadash"`, `DB: "inovacode"`, `BUCKET: "inovamail-storage"`, `run_worker_first: ["/api/*"]`, `CF_TEAM_DOMAIN`), `vite.config.ts` e middleware validando JWT via `@inovamail/auth` + lookup de `users` sem auto-provisionamento + `assertAdminUser`.

- [ ] **Step 4: Implementar módulos de rotas e gravação em `audit_logs`**

Implementar `routes-overview.ts`, `routes-accounts.ts` (com bloqueio ao rebaixar/desativar último admin e sem nunca retornar `passwordHash`/`clientSecretHash`), `routes-mailboxes.ts` (validação estrita `@inovacode.dev` e unicidade de endereço), `routes-features.ts` e `routes-audit.ts` (paginação e filtros Zod).

- [ ] **Step 5: Rodar typecheck, lint e testes de `@inovamail/admin`**

Run: `pnpm --filter @inovamail/admin typecheck && pnpm --filter @inovamail/admin test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/admin
git commit -m "feat(admin): create InovaDash worker APIs with admin guard, metrics, shared mailboxes, flags, and audit"
```

---

### Task 5: Interface Web do InovaDash (`apps/admin/src/web`)

**Files:**
- Create: `apps/admin/index.html`
- Create: `apps/admin/src/web/main.tsx`
- Create: `apps/admin/src/web/styles.css`
- Create: `apps/admin/src/web/tokens.css`
- Create: `apps/admin/src/web/App.tsx`
- Create: `apps/admin/src/web/components/api.ts`
- Create: `apps/admin/src/web/components/types.ts`
- Create: `apps/admin/src/web/components/UiPrimitives.tsx`
- Create: `apps/admin/src/web/components/OverviewPanel.tsx`
- Create: `apps/admin/src/web/components/AccountsPanel.tsx`
- Create: `apps/admin/src/web/components/SharedMailboxesPanel.tsx`
- Create: `apps/admin/src/web/components/SsoClientsPanel.tsx`
- Create: `apps/admin/src/web/components/FeaturesPanel.tsx`
- Create: `apps/admin/src/web/components/AuditLogsPanel.tsx`

**Interfaces:**
- Consome os endpoints de Task 4 via `apiFetch`.
- Segue o mesmo padrão visual do InovaMail (tokens dark/light, `@phosphor-icons/react`, modal com `<dialog>`, seletor popover no top layer, sem `setState` síncrono em `useEffect`).

- [ ] **Step 1: Criar shell visual, tokens e componentes de UI base em `apps/admin/src/web`**

Configurar layout com barra lateral fixa (`Visão geral`, `Contas e acessos`, `Caixas compartilhadas`, `SSO e OIDC`, `Módulos e permissões`, `Auditoria`), header com troca de tema e identificação do administrador conectado.

- [ ] **Step 2: Implementar os painéis funcionais**

Implementar os 6 painéis (`OverviewPanel`, `AccountsPanel`, `SharedMailboxesPanel`, `SsoClientsPanel`, `FeaturesPanel`, `AuditLogsPanel`) com modais de criação, caixas de cópia única para token de ativação e `clientSecret`, filtros de auditoria e confirmações seguras antes de desativar contas/clientes.

- [ ] **Step 3: Rodar typecheck, lint e build Vite de `@inovamail/admin`**

Run: `pnpm --filter @inovamail/admin typecheck && pnpm run lint && pnpm --filter @inovamail/admin build`
Expected: PASS com 0 avisos.

- [ ] **Step 4: Commit**

```bash
git add apps/admin/index.html apps/admin/src/web
git commit -m "feat(admin-ui): build InovaDash frontend panels for admin.inovacode.dev"
```

---

### Task 6: Integração de auditoria SSO, feature flags e atalho no `InovaMail` (`apps/workspace`)

**Files:**
- Modify: `apps/workspace/src/worker.ts` (`/api/v1/me` inclui `enabledFeatures`)
- Modify: `apps/workspace/src/server/routes-sso.ts` (registrar eventos SSO em `audit_logs`)
- Modify: `apps/workspace/src/server/routes-admin.ts` (registrar eventos admin residuais ou direcionar para `@inovamail/db` audit)
- Modify: `apps/workspace/src/web/components/SettingsView.tsx`
- Modify: `apps/workspace/src/web/components/types.ts`
- Test: `apps/workspace/src/worker.test.ts`

**Interfaces:**
- Consumes: `recordAuditLog` e `listEffectiveFeaturesForUser` de `@inovamail/db`.
- `/api/v1/me` passa a incluir `enabledFeatures: string[]` na resposta JSON (adição compatível com contrato atual).

- [ ] **Step 1: Escrever testes em `apps/workspace/src/worker.test.ts`**

Validar retorno de `enabledFeatures` em `/api/v1/me` e gravação de evento `audit_logs` em falha/sucesso de autenticação SSO.

- [ ] **Step 2: Rodar testes para confirmar falha**

Run: `pnpm --filter @inovamail/workspace test`
Expected: FAIL.

- [ ] **Step 3: Integrar `@inovamail/db` audit/features em `worker.ts` e `routes-sso.ts`**

Gravar `audit_logs` em ativação de conta, login por senha/Passkey, tentativa inválida de login, cadastro/remoção de Passkey e emissão de token OIDC; expor `enabledFeatures` em `/api/v1/me`.

- [ ] **Step 4: Atualizar `SettingsView.tsx`**

Na aba de administração em `SettingsView.tsx`, exibir resumo e botão `"Abrir InovaDash (admin.inovacode.dev)"` para administradores em vez de duplicar painéis pesados dentro do cliente de e-mail.

- [ ] **Step 5: Rodar suíte completa do monorepo**

Run: `pnpm run typecheck && pnpm run lint && pnpm -r --workspace-concurrency=1 test && pnpm run build`
Expected: PASS com 0 erros e 0 avisos.

- [ ] **Step 6: Commit**

```bash
git add apps/workspace
git commit -m "feat(workspace): integrate SSO audit logs, feature flags, and link to InovaDash"
```

---

### Task 7: Ambiente local Docker, deploy Cloudflare e guia de publicação para `admin.inovacode.dev`

**Files:**
- Modify: `docker-compose.yml` (serviço `inovadash` na porta `8789` compartilhando volume `wrangler_state` de D1/R2 com `inovamail`)
- Modify: `package.json` (scripts `dev:admin`, `deploy:admin`, `deploy:all`)
- Update: `docs/superpowers/plans/runbook-d1-inovacode.md` (passo a passo Cloudflare Access para `admin.inovacode.dev` restrito a admins + segredo `CF_ACCESS_AUD` próprio + cliente OIDC InovaMail se aplicável)

- [ ] **Step 1: Atualizar `docker-compose.yml` e `package.json` raiz**

Permitir subir `inovamail` (`:8788`) e `inovadash` (`:8789`) compartilhando o mesmo volume local `.wrangler/state` (mesmo D1 e R2 em desenvolvimento).

- [ ] **Step 2: Verificar inicialização local e fluxo E2E entre os dois apps**

Run: `./scripts/local-up.sh` e testar em `http://localhost:8789` criação de conta/caixa compartilhada/flag no InovaDash refletindo imediatamente em `http://localhost:8788`.
Expected: PASS com 0 erros de console e rede.

- [ ] **Step 3: Commit final e preparo de deploy**

```bash
git add docker-compose.yml package.json docs/superpowers/plans/runbook-d1-inovacode.md
git commit -m "chore(infra): wire shared local docker state and deploy scripts for InovaDash"
```
