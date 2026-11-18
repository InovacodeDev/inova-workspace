# Plano de Implementação: Conectores de IA (`InovaAdmin` + `InovaKanban` MCP/REST)

**Objetivo:** Permitir criação e gestão de Conectores de IA no InovaAdmin (modo Global ou Usuário IA) com autenticação Bearer `inova_ai_...` e servidor MCP JSON-RPC 2.0 no InovaKanban.

**Spec:** [2026-11-18-ai-connectors-architecture.md](file:///Users/titorm/Inovacode/inova-workspace/docs/superpowers/specs/2026-11-18-ai-connectors-architecture.md)

## Tarefas

1. **Schema D1, Migração `0006` e Utilitários (`packages/db`):**
   - Adicionar tabela `aiConnectors` em `packages/db/src/schema.ts`.
   - Criar `packages/db/drizzle/migrations/0006_ai_connectors.sql` e atualizar `meta/_journal.json`.
   - Criar `packages/db/src/connectors.ts` com geração de segredo, extração/hash de token Bearer, validação de escopos e autenticação no D1.
   - Atualizar `packages/db/src/index.ts` e `packages/db/src/index.test.ts`.
2. **Backend Admin (`apps/admin/src/server/*`):**
   - Criar `apps/admin/src/server/routes-connectors.ts` (`GET`, `POST`, `PATCH`, `POST /:id/rotate`, `DELETE`) com provisionamento opcional de conta IA e auditoria sem vazamento de segredos.
   - Registrar rotas em `apps/admin/src/worker.ts`.
3. **Frontend Admin (`apps/admin/src/web/*`):**
   - Adicionar seção `connectors` em `types.ts` e `App.tsx`.
   - Criar `AiConnectorsPanel.tsx` com criação de conector Global ou Usuário IA, seleção de escopos/projetos, cópia de token, snippet MCP JSON e exemplo cURL.
4. **Auth Híbrida e Servidor MCP (`apps/kanban/src/server/*`):**
   - Suportar token `inova_ai_...` em `authMiddleware.ts` com verificação de escopos e restrição de `projectIds` em `access.ts` e rotas de projetos.
   - Implementar `routes-mcp.ts` em `/api/v1/mcp` com tools para Kanban, Docs, Mail, Calendar e Drive.
5. **Limpeza no InovaMail e Verificação:**
   - Remover aba residual `admin` de `apps/mail/src/web/components/SettingsView.tsx`.
   - Adicionar testes em `apps/admin/src/worker.test.ts` e `apps/kanban/src/worker.test.ts`.
   - Executar `pnpm run typecheck`, `pnpm run lint`, `pnpm run test` e `pnpm run format:check`.
