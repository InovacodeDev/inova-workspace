# Arquitetura: Conectores de IA (`InovaAdmin` + `InovaKanban` MCP/REST)

## Visão geral

Os **Conectores de IA** permitem conectar assistentes externos (Claude, Antigravity, Cursor, ChatGPT ou clientes MCP customizados) ao **InovaKanban** e aos módulos habilitados do **InovaWorkspace**. A criação, rotação de chaves, revogação e exclusão ficam restritas ao **InovaAdmin** (`admin.inovacode.dev`).

```
  Agente de IA (Claude / Cursor / Antigravity)
        │  Authorization: Bearer inova_ai_<segredo>
        ▼
  https://kanban.inovacode.dev/api/v1/mcp   (JSON-RPC 2.0 MCP)
  https://kanban.inovacode.dev/api/v1/*     (API REST Kanban)
        │
        ▼
  authenticateAiConnectorToken() ──▶ D1: ai_connectors + users
```

## Modos de identidade

1. **Conector Global (`mode = 'global'`):**
   - Opera com acesso transversal aos projetos habilitados do InovaKanban e módulos do ecossistema.
   - Registra autoria vinculada à conta administradora associada ao conector.
2. **Usuário para a IA (`mode = 'user'`):**
   - Vincula uma conta existente ou cria uma conta ativa dedicada (ex.: `claude@inovacode.dev`) no momento da criação do conector.
   - A conta dedicada aparece como `reporter`, `assignee`, `author` e `actor` nas tarefas, comentários e histórico.
   - Respeita os papéis (`lead`, `member`, `viewer`) em `kanban_project_members` e a lista `projectIds` configurada no conector.

## Escopos de permissão

| Escopo           | Finalidade                                                        |
| ---------------- | ----------------------------------------------------------------- |
| `kanban:read`    | Listar projetos, quadros, sprints e issues.                       |
| `kanban:write`   | Criar projetos, sprints, issues, comandos YouTrack e comentários. |
| `docs:read`      | Listar e ler páginas do InovaDocs.                                |
| `docs:write`     | Criar ou atualizar páginas no InovaDocs.                          |
| `mail:read`      | Consultar conversas de e-mail da conta vinculada.                 |
| `mail:write`     | Reservado para ações de escrita em caixas permitidas.             |
| `calendar:read`  | Listar eventos de agenda da conta vinculada.                      |
| `calendar:write` | Criar eventos de agenda na conta vinculada.                       |
| `drive:read`     | Listar arquivos e pastas do InovaDrive da conta vinculada.        |
| `drive:write`    | Reservado para ações de escrita em arquivos permitidos.           |

Escopos `:write` concedem automaticamente o respectivo escopo `:read`.

## Modelo de dados (`0006`)

A migração `0006_ai_connectors.sql` adiciona a tabela `ai_connectors`:

| Coluna                      | Tipo          | Finalidade                                                                    |
| --------------------------- | ------------- | ----------------------------------------------------------------------------- |
| `id`                        | `text` PK     | Identificador único do conector.                                              |
| `name`                      | `text`        | Nome descritivo exibido no InovaAdmin.                                        |
| `provider`                  | `text`        | Provedor alvo (`mcp`, `claude`, `openai`, `cursor`, `antigravity`, `custom`). |
| `mode`                      | `text`        | Modo de identidade (`global` ou `user`).                                      |
| `user_id`                   | `text` FK     | Conta associada ao conector em `users`.                                       |
| `token_prefix`              | `text`        | Prefixo público da chave (`inova_ai_XXXXXXXX`).                               |
| `token_hash`                | `text` unique | Hash SHA-256 hex do token Bearer.                                             |
| `scopes_json`               | `text`        | Lista JSON de escopos ativos.                                                 |
| `project_ids_json`          | `text`        | Lista JSON de IDs de projetos restritos (vazio = todos acessíveis).           |
| `status`                    | `text`        | Estado (`active` ou `revoked`).                                               |
| `last_used_at`              | `integer`     | Timestamp do último uso autenticado.                                          |
| `expires_at`                | `integer`     | Timestamp opcional de expiração.                                              |
| `created_by`                | `text` FK     | Administrador que criou o conector.                                           |
| `created_at` / `updated_at` | `integer`     | Datas de criação e atualização.                                               |

## Servidor MCP e separação de apps

- O endpoint `/api/v1/mcp` no Worker `apps/kanban` implementa JSON-RPC 2.0 (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) sobre HTTP.
- O middleware de `apps/kanban` aceita `Authorization: Bearer inova_ai_...` ou header `x-inova-ai-key` antes da verificação do Cloudflare Access.
- O `InovaMail` remove a aba residual de administração em `SettingsView.tsx`, mantendo gestão administrativa e conectores de IA exclusivamente no `InovaAdmin`.
