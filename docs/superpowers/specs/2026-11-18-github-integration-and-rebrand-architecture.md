# Arquitetura: Integração GitHub (`InovaAdmin` + `InovaFlow`) e Rebrand `InovaAtlas` & `InovaFlow`

## Visão geral

A atualização renomeia **InovaDocs** para **InovaAtlas** e **InovaKanban** para **InovaFlow** na interface de usuário e no catálogo de módulos, mantendo as chaves técnicas `docs` e `kanban` para preservar compatibilidade com flags existentes no banco `inovacode`. Além disso, adiciona integração completa com o **GitHub** para vincular repositórios aos projetos e associar Issues e Pull Requests às tarefas do InovaFlow.

```
  InovaAdmin (admin.inovacode.dev)
    └─▶ github_connections (PAT mascarado, ownerLogin, webhookSecret)
    └─▶ github_project_repos (vínculo owner/repo ↔ projeto InovaFlow)

  InovaFlow (kanban.inovacode.dev)
    ├─▶ Aba "GitHub & PRs": repositórios, Issues/PRs, sync e criação 1-clique
    ├─▶ Modal da Tarefa: PRs e Issues vinculados em github_issue_links
    └─▶ Servidor MCP (/api/v1/mcp): tools github_* para agentes de IA
```

## Modelo de dados (`0007_github_integration.sql`)

| Tabela                 | Finalidade                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| `github_connections`   | Armazena conexões GitHub gerenciadas pelo administrador no InovaAdmin.                                         |
| `github_project_repos` | Vincula repositórios `owner/repo` aos projetos do InovaFlow com flags `auto_link_by_key` e `auto_move_status`. |
| `github_issue_links`   | Registra Issues e Pull Requests do GitHub associados a projetos e tarefas `KEY-N`.                             |

A migração `0007` também atualiza `app_features.name` para `InovaAtlas` (`key = 'docs'`) e `InovaFlow` (`key = 'kanban'`).

## Regras de vínculo e automação

- **Auto-link por chave (`KEY-N`):** Ao registrar ou sincronizar um PR ou Issue do GitHub, o servidor extrai chaves `${PROJECT_KEY}-N` do título e do nome da branch e vincula automaticamente à tarefa correspondente.
- **Auto-status:** Quando `auto_move_status` está ativo na configuração do repositório, PRs abertos movem tarefas em `backlog`, `todo` ou `in_progress` para `in_review`. PRs com estado `merged` e Issues fechadas movem a tarefa vinculada para `done` com registro em `kanban_issue_activities`.
- **Segurança:** O `accessToken` e o `webhookSecret` nunca são expostos em endpoints de listagem ou em `audit_logs`.
