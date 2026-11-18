# Plano de Implementação: Integração GitHub e Rebrand `InovaAtlas` & `InovaFlow`

**Objetivo:** Integrar repositórios, Issues e Pull Requests do GitHub ao fluxo de projetos do InovaFlow com gestão de credenciais no InovaAdmin, e aplicar o rebrand para InovaAtlas e InovaFlow.

**Spec:** [2026-11-18-github-integration-and-rebrand-architecture.md](file:///Users/titorm/Inovacode/inova-workspace/docs/superpowers/specs/2026-11-18-github-integration-and-rebrand-architecture.md)

## Tarefas

1. **Schema D1, Migração `0007` e Helpers (`packages/db`):**
   - Adicionar `githubConnections`, `githubProjectRepos` e `githubIssueLinks` em `packages/db/src/schema.ts`.
   - Gerar migração `0007_github_integration.sql` e atualizar nomes de `docs` (`InovaAtlas`) e `kanban` (`InovaFlow`) em `app_features`.
   - Criar `packages/db/src/github.ts`, exportar em `index.ts` e atualizar `index.test.ts`.
2. **Backend e UI do GitHub no InovaAdmin (`apps/admin`):**
   - Criar `apps/admin/src/server/routes-github.ts` e montar em `apps/admin/src/worker.ts`.
   - Estender `apps/admin/src/web/components/AiConnectorsPanel.tsx` e `types.ts` com gestão de conexões GitHub e vínculo de repositórios a projetos.
3. **Backend e MCP GitHub no InovaFlow (`apps/kanban`):**
   - Criar `apps/kanban/src/server/routes-github.ts` com auto-link por `KEY-N`, transição automática de status, criação de tarefa a partir do GitHub e sincronização API/payload.
   - Retornar `githubLinks` em `GET /issues/:id` e adicionar `github_*` em `routes-mcp.ts`.
4. **Interface GitHub no InovaFlow e Rebrand:**
   - Criar `GithubIntegrationView.tsx` e integrar seção GitHub em `IssueDetailModal.tsx` e `App.tsx`.
   - Atualizar logos, títulos e `AppLauncherMenu.tsx` para `InovaAtlas` e `InovaFlow` em todos os apps.
5. **Testes e Verificação:**
   - Adicionar testes de API e MCP em `apps/admin/src/worker.test.ts` e `apps/kanban/src/worker.test.ts`.
   - Rodar `typecheck`, `lint`, `test`, `prettier --check` e builds de todos os apps.
