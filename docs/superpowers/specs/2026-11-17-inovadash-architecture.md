# Arquitetura: InovaDash (`admin.inovacode.dev`) e Banco Central `inovacode`

## Visão geral

O **InovaDash** centraliza a administração do ecossistema Inovacode em `https://admin.inovacode.dev`. Ele roda em um Worker Cloudflare dedicado (`apps/admin`), protegido por uma aplicação Cloudflare Access exclusiva para administradores e por validação server-side obrigatória no banco D1 compartilhado **`inovacode`**.

```
                   ┌───────────────────────────────────────────┐
                   │         Cloudflare Zero Trust             │
                   └──────────────┬──────────────┬─────────────┘
                                  │              │
         mail.inovacode.dev       │              │  admin.inovacode.dev
       (Membros + Admins)         │              │  (Somente Admins)
                                  ▼              ▼
                        ┌──────────────┐  ┌──────────────┐
                        │  inovamail   │  │  inovadash   │
                        │ apps/worksp. │  │  apps/admin  │
                        └───────┬──────┘  └──────┬───────┘
                                │                │
                                └────────┬───────┘
                                         ▼
                        ┌─────────────────────────────────┐
                        │  Cloudflare D1: "inovacode"     │
                        │  + R2: "inovamail-storage"      │
                        └─────────────────────────────────┘
```

## Decisões arquiteturais

1. **Worker dedicado (`apps/admin`):** isola o bundle de interface administrativa, permite uma política Access separada (`CF_ACCESS_AUD` exclusivo) para `admin.inovacode.dev` e evita inflar o cliente do `InovaMail`.
2. **D1 único chamado `inovacode`:** o Cloudflare D1 não oferece comando de renomeação direto (`wrangler d1` suporta `create`, `export`, `execute`, `time-travel` e `delete`). O banco atual `inovamail-db` será exportado, importado no novo banco `inovacode` e vinculado pelo mesmo nome lógico `DB` em `apps/workspace` e `apps/admin`.
3. **Migrações centralizadas em `packages/db`:** as migrações Drizzle passam a ter uma única origem (`packages/db/drizzle/migrations`) referenciada por ambos os `wrangler.jsonc`, evitando conflito de histórico de schema.
4. **Dupla barreira de acesso admin:**
   - **Camada 1 (Edge):** aplicação Cloudflare Access para `admin.inovacode.dev` permitindo somente os e-mails administradores cadastrados.
   - **Camada 2 (Worker):** toda rota `/api/v1/admin/*` valida JWT via `@inovamail/auth`, consulta `users` no D1 `inovacode` sem auto-provisionamento e exige `user.role === 'admin'` e `user.status === 'active'` (retorna `403` para qualquer outro caso).
   - No modo local (`LOCAL_DEV_AUTH=true` em `localhost`), o usuário de teste exige `role === 'admin'` explícito no banco local.
5. **Reuso de infraestrutura de identidade:** o provedor OIDC/Passkeys (`/.well-known/*`, `/oauth/*`, `/sso/login`, `/activate`, `/api/v1/public/*`) permanece servido em `apps/workspace` / `auth.inovacode.dev`, enquanto o `InovaDash` gerencia contas, clientes OIDC, métricas, caixas compartilhadas, feature flags e logs de auditoria no mesmo D1 `inovacode`.

## Modelo de dados incremental (migração `0003`)

O schema em `packages/db/src/schema.ts` já possui `users`, `activationTokens`, `passkeys`, `ssoSessions`, `oidcClients`, `mailboxes` (`type: 'personal' | 'shared'`) e `mailboxMembers` (`permission: 'owner' | 'editor' | 'viewer'`). A V1 do InovaDash adiciona 3 tabelas:

| Tabela | Colunas principais | Finalidade |
| --- | --- | --- |
| `audit_logs` | `id`, `actorUserId`, `actorEmail`, `action`, `targetType`, `targetId`, `status`, `metadataJson`, `ipAddress`, `userAgent`, `createdAt` | Registrar ações administrativas e eventos SSO (login, falhas, emissão de token, alterações de conta). |
| `app_features` | `key`, `name`, `description`, `enabledGlobally`, `updatedAt` | Catálogo central de módulos do workspace (`mail`, `calendar`, `drive`, `sso`, `dash` e futuras ferramentas). |
| `user_app_access` | `id`, `userId`, `featureKey`, `enabled`, `grantedBy`, `updatedAt` | Sobrescrita de permissão por usuário em cada módulo (`unique(userId, featureKey)`). |

## Módulos da V1 no InovaDash

1. **Visão Geral & Métricas:** total de contas por status, sessões SSO ativas, Passkeys cadastradas, consumo de armazenamento (soma de `messages`, `attachments` e `files` por usuário e total), volume de e-mails (7 e 30 dias) e eventos de agenda.
2. **Contas & Acessos:** criar contas `@inovacode.dev`, informar/editar e-mail de recuperação, gerar/regenerar token de ativação (48h), alternar `role` (`admin` / `member`), desativar/reativar conta (`status`), inspecionar Passkeys e revogar sessões em `sso_sessions`.
3. **Caixas Compartilhadas:** criar e editar `mailboxes` com `type = 'shared'` (ex.: `contato@inovacode.dev`, `financeiro@inovacode.dev`) e atribuir membros (`mailbox_members`) com permissão `owner`, `editor` ou `viewer`.
4. **SSO & Clientes OIDC:** criar/excluir `oidc_clients` (Cloudflare Zero Trust, Claude Team/Enterprise e apps internos) e consultar URLs públicas de descoberta e chaves `oidc_signing_keys`.
5. **Módulos & Feature Flags:** habilitar/desabilitar recursos globalmente (`app_features`) ou por colaborador (`user_app_access`). O endpoint `/api/v1/me` do InovaMail lê essas flags para exibir ou bloquear módulos.
6. **Auditoria & Segurança:** tabela filtrável por ação, ator, alvo e status (`success` / `failure`), com paginação por cursor/data.

## Transição no `InovaMail` (`apps/workspace`)

- `apps/workspace` remove o painel inline de gestão em `SettingsView.tsx` após o `InovaDash` ficar ativo, mantendo um link externo seguro para `https://admin.inovacode.dev` apenas quando `user.role === 'admin'`.
- Os fluxos públicos de SSO/OIDC em `routes-sso.ts` passam a gravar eventos em `audit_logs`.
