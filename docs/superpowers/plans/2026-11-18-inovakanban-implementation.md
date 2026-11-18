# Plano de Implementação: InovaKanban (`apps/kanban`)

**Objetivo:** Implementar o aplicativo `apps/kanban` (`@inovamail/kanban`, Worker `inovakanban`) estilo Atlassian Jira e JetBrains YouTrack integrado ao D1 `inovacode`.

**Spec:** [2026-11-18-inovakanban-architecture.md](file:///Users/titorm/Inovacode/inova-workspace/docs/superpowers/specs/2026-11-18-inovakanban-architecture.md)

## Tarefas

1. **Schema D1 e Migração `0005` (`packages/db`):**
   - Adicionar `kanbanProjects`, `kanbanProjectMembers`, `kanbanColumns`, `kanbanSprints`, `kanbanIssues`, `kanbanIssueComments` e `kanbanIssueActivities` em `packages/db/src/schema.ts`.
   - Gerar migração `0005` e incluir seed idempotente da feature `kanban` em `app_features`.
   - Atualizar testes de `packages/db` e `apps/mail`.
2. **Backend Worker Hono (`apps/kanban/src/server/*`):**
   - Implementar middleware Access/local, bloqueio `disabled`, verificação da feature `kanban` e seed do projeto inicial `INOVA`.
   - Implementar parser de busca estruturada e barra de comandos YouTrack em `queryParser.ts`.
   - Implementar rotas de projetos/colunas/membros, sprints Scrum (com rollover) e issues/subtarefas/comentários/atividades/métricas.
3. **Frontend React 19 (`apps/kanban/src/web/*`):**
   - Criar Shell com quadro Kanban (limite WIP e movimentação acessível), Backlog e Sprints Scrum, Lista YouTrack, Relatórios ágeis e Modal completo de issue com barra de comando.
4. **Infraestrutura e Testes:**
   - Adicionar testes completos em `apps/kanban/src/worker.test.ts`.
   - Atualizar `package.json`, `Dockerfile.dev`, `docker-compose.yml`, `scripts/docker-kanban-dev.sh`, `scripts/local-up.sh` e `README.md`.
   - Executar `typecheck`, `lint`, `test`, `format:check` e `build`.
