# Arquitetura: InovaKanban (`kanban.inovacode.dev`)

## Visão geral

O **InovaKanban** centraliza gestão ágil de projetos, quadros Kanban com limite WIP, sprints Scrum e rastreamento de issues estilo **Atlassian Jira** e **JetBrains YouTrack** em `https://kanban.inovacode.dev` (porta local `8791`). Ele roda no Worker Cloudflare `apps/kanban` (`@inovamail/kanban`), conectado ao banco D1 compartilhado `inovacode`, ao bucket R2 `inovamail-storage` e ao Cloudflare Access.

```
                   ┌───────────────────────────────────────────┐
                   │         Cloudflare Zero Trust             │
                   └──────────────────────┬────────────────────┘
                                          │
                                kanban.inovacode.dev
                                          ▼
                                 ┌─────────────────┐
                                 │   inovakanban   │
                                 │   apps/kanban   │
                                 └────────┬────────┘
                                          │
                                          ▼
                   ┌───────────────────────────────────────────┐
                   │  Cloudflare D1: "inovacode"               │
                   │  + R2: "inovamail-storage"                │
                   └───────────────────────────────────────────┘
```

## Decisões arquiteturais

1. **Worker dedicado (`apps/kanban`):** isola o bundle do tracker ágil, utiliza `CF_ACCESS_AUD` próprio para `kanban.inovacode.dev` e compartilha usuários, permissões e auditoria no D1 `inovacode`.
2. **Controle por feature flag (`kanban`):** a migração `0005` registra a feature `kanban` em `app_features`. Todas as rotas `/api/v1/*` (exceto `/api/v1/health` e `/api/v1/me`) verificam `listEffectiveFeaturesForUser` e bloqueiam com `403` (`feature_disabled`) quando desabilitada.
3. **Chaves sequenciais atômicas (`KEY-N`):** a criação de issues executa `UPDATE kanban_projects SET issue_counter = issue_counter + 1 WHERE id = ? RETURNING issue_counter` no SQLite/D1 para evitar colisão de numeração entre requisições simultâneas.
4. **Sintaxe de consulta e comandos estilo JetBrains YouTrack:**
   - Busca estruturada: `status:in_progress`, `priority:critical`, `type:bug`, `assignee:me`, `sprint:active`, `sprint:backlog`, `label:d1` combinados com texto livre.
   - Barra de comandos: aplica alterações em lote na issue (`status in_review priority high points 5 assign me +label release -label wip`).
5. **Ciclo de vida de Sprints Scrum:** apenas uma sprint fica com `status = 'active'` por projeto (concorrência retorna `409`). Ao encerrar uma sprint, issues não concluídas migram automaticamente para outra sprint escolhida ou retornam para o backlog.
6. **Trilha de alterações por campo:** toda criação, atualização ou execução de comando grava eventos tipados em `kanban_issue_activities`.

## Modelo de dados (`0005`)

| Tabela                    | Finalidade                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `kanban_projects`         | Projetos (`key`, nome, tipo `scrum` ou `kanban`, `issue_counter`, líder).                        |
| `kanban_project_members`  | Membros e papéis (`lead`, `member`, `viewer`) por projeto.                                       |
| `kanban_columns`          | Colunas configuráveis do quadro com `status_key`, ordem e `wip_limit`.                           |
| `kanban_sprints`          | Sprints (`planned`, `active`, `completed`), meta e datas.                                        |
| `kanban_issues`           | Issues (`epic`, `story`, `task`, `bug`, `subtask`), hierarquia `parent_id`, prioridade e pontos. |
| `kanban_issue_comments`   | Comentários nas issues.                                                                          |
| `kanban_issue_activities` | Histórico de mudanças de campo por issue.                                                        |
