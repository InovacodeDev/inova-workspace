# Plano de Implementação: InovaDocs (`apps/docs`)

**Objetivo:** Implementar o aplicativo `apps/docs` (`@inovamail/docs`, Worker `inovadocs`) estilo Atlassian Confluence integrado ao D1 `inovacode` e ao R2 `inovamail-storage`.

**Spec:** [2026-11-18-inovadocs-architecture.md](file:///Users/titorm/Inovacode/inova-workspace/docs/superpowers/specs/2026-11-18-inovadocs-architecture.md)

## Tarefas

1. **Schema D1 e Migração `0004` (`packages/db`):**
   - Adicionar `docSpaces`, `docSpaceMembers`, `docPages`, `docPageRevisions`, `docPageComments`, `docPageStars` e `docPageAttachments` em `packages/db/src/schema.ts`.
   - Gerar migração `0004` e incluir seed idempotente da feature `docs` em `app_features`.
   - Atualizar testes de `packages/db` e `apps/mail`.
2. **Backend Worker Hono (`apps/docs/src/server/*`):**
   - Implementar middleware de autenticação Access/local, bloqueio `disabled`, verificação da feature `docs` e bootstrap de espaço inicial `GERAL`.
   - Implementar rotas de espaços, membros, páginas em árvore, templates, revisões com restauração, comentários, favoritos, anexos R2, lixeira, visão geral e busca.
3. **Frontend React 19 (`apps/docs/src/web/*`):**
   - Criar Shell estilo Confluence com árvore hierárquica de páginas, visor/editor Markdown com sumário automático, galeria de templates, comentários resolvidos, histórico de revisões, anexos e lixeira.
4. **Infraestrutura e Testes:**
   - Adicionar testes completos em `apps/docs/src/worker.test.ts`.
   - Configurar scripts em `package.json`, `Dockerfile.dev`, `docker-compose.yml`, `scripts/docker-docs-dev.sh`, `scripts/local-up.sh` e `README.md`.
   - Executar `typecheck`, `lint`, `test`, `format:check` e `build`.
