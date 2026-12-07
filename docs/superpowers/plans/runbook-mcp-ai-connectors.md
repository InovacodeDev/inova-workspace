# Runbook de Conexão: Servidor MCP e Conectores de IA (`InovaFlow` / `InovaAdmin`)

ATENÇÃO: Nunca registre o token bruto (`inova_ai_...`) em código, commits ou arquivos públicos. O painel **InovaAdmin** exibe a chave apenas uma vez na criação e na rotação, armazenando apenas o hash SHA-256 no banco D1.

ATENÇÃO: Não exponha o restante do domínio `flow.inovacode.dev` como público no Cloudflare Zero Trust Access. Libere com regra `Bypass` apenas o caminho exato `flow.inovacode.dev/api/v1/mcp` caso clientes externos não enviem cookies do Cloudflare Access.

CUIDADO: Aplique as migrations `0006_ai_connectors.sql` e `0007_github_integration.sql` no banco D1 `inovacode` antes de publicar ou testar o servidor MCP. O Worker falha se as tabelas `ai_connectors` e `github_*` não existirem.

CUIDADO: Escolha o modo `user` ao conectar agentes autônomos por aplicação e restrinja os projetos permitidos. O modo `global` atua com privilégio administrativo amplo sobre todo o workspace.

## Pré-requisitos

- Instale `Node.js 22+` e `pnpm 10+` no ambiente local.
- Autentique o Wrangler na Cloudflare com `pnpm exec wrangler login`.
- Confirme que o Worker `inovaadmin` (`apps/admin`) e o Worker `inovakanban` (`apps/kanban`) estão publicados ou ativos localmente.
- Confirme acesso administrativo (`role = admin`) no domínio `@inovacode.dev` para gerenciar conectores no **InovaAdmin**.

## Visão geral do servidor MCP

| Recurso                              | Valor                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| Nome do servidor (`serverInfo.name`) | `inova-workspace-mcp`                                                          |
| Versão do protocolo                  | `2024-11-05` (JSON-RPC 2.0 sobre HTTP)                                         |
| Endpoint de produção                 | `https://flow.inovacode.dev/api/v1/mcp`                                        |
| Endpoint local                       | `http://localhost:8791/api/v1/mcp`                                             |
| Painel de criação                    | `https://admin.inovacode.dev` → aba `Conectores de IA`                         |
| Cabeçalhos de autenticação           | `Authorization: Bearer inova_ai_<token>` ou `X-Inova-AI-Key: inova_ai_<token>` |
| Prefixo do segredo                   | `inova_ai_`                                                                    |

## Passo 1: Aplicar as migrations `0006` e `0007` no banco D1

Execute o script unificado no banco local para desenvolvimento:

```bash
pnpm run db:migrate
```

Execute o script no banco D1 remoto para produção:

```bash
pnpm run db:migrate:remote
```

Verifique as tabelas criadas e os nomes atualizados em `app_features`:

```bash
pnpm --filter @inovamail/kanban exec wrangler d1 execute inovacode --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND (name = 'ai_connectors' OR name LIKE 'github_%') ORDER BY name;"
pnpm --filter @inovamail/kanban exec wrangler d1 execute inovacode --remote --command "SELECT key, name, enabled_globally FROM app_features WHERE key IN ('docs', 'kanban');"
```

Confirme a presença das tabelas `ai_connectors`, `github_connections`, `github_issue_links` e `github_project_repos`, e os nomes `InovaAtlas` e `InovaFlow`.

## Passo 2: Configurar exceção para `/api/v1/mcp` no Cloudflare Access (Produção)

Clientes MCP externos (Claude, Antigravity, Cursor e CLI) autenticam com `Bearer inova_ai_...` e não possuem cookie de sessão do Cloudflare Access. Se o Access exigir login em todo o domínio `flow.inovacode.dev`, clientes externos receberão redirecionamento HTML (HTTP `302`) antes de atingir o Worker.

1. Acesse o painel **Cloudflare Zero Trust → Access → Applications**.
2. Crie uma aplicação **Self-hosted** dedicada para `flow.inovacode.dev/api/v1/mcp`.
3. Adicione uma política com ação **Bypass** e seletor **Everyone** aplicada exclusivamente a esse caminho (`/api/v1/mcp`).
4. Mantenha a aplicação principal de `flow.inovacode.dev` com política **Allow** restrita a `@inovacode.dev`.

O middleware em [authMiddleware.ts](file:///Users/titorm/Inovacode/inova-workspace/apps/kanban/src/server/authMiddleware.ts) valida o token `inova_ai_...` por hash SHA-256 em toda requisição enviada a `/api/v1/mcp`.

## Passo 3: Criar um Conector de IA no InovaAdmin

1. Acesse **InovaAdmin** (`https://admin.inovacode.dev` em produção ou `http://localhost:8789` local).
2. Abra a aba **Conectores de IA** no menu lateral.
3. Clique em **Novo conector de IA**.
4. Preencha o nome do conector e escolha o provedor (`mcp`, `claude`, `antigravity`, `cursor`, `openai` ou `custom`).
5. Selecione o modo de operação:
   - **Modo `global`**: utiliza a identidade do administrador que criou o conector e enxerga todo o workspace conforme os escopos selecionados.
   - **Modo `user`**: vincula o conector a uma conta dedicada de IA. Você pode selecionar um usuário existente ou criar o usuário de IA em um clique preenchendo nome, e-mail (`@inovacode.dev`) e papel nos projetos.
6. Marque os escopos necessários (por padrão `kanban:read` e `kanban:write`).
7. Em modo `user`, selecione os projetos permitidos do **InovaFlow** (ou deixe todos liberados).
8. Defina a validade (`Sem expiração`, `30`, `90` ou `365` dias) e salve.
9. Copie o token exibido no modal (`inova_ai_...`) e armazene em local seguro.

## Passo 4: Conectar clientes de IA ao servidor MCP

Substitua `inova_ai_SEU_TOKEN` pelo segredo copiado no Passo 3. Em testes locais sem domínio público, substitua a URL por `http://localhost:8791/api/v1/mcp`.

### Configuração automática para todos os provedores (`npx`)

Execute o configurador interativo para gravar Antigravity, Cursor, Claude Code, Claude Desktop, VS Code, Windsurf e Codex de uma vez:

```bash
npx ./packages/mcp-setup --token inova_ai_SEU_TOKEN --verify
```

Ou execute pelo script do workspace:

```bash
pnpm run mcp:setup
```

Para configurar apenas provedores detectados ou restringir ao projeto atual, use `--providers detected` ou `--scope project`.

### Google Antigravity (`mcp_config.json`)

Adicione o bloco abaixo no arquivo de configuração MCP do cliente:

```json
{
  "mcpServers": {
    "inova-flow": {
      "serverUrl": "https://flow.inovacode.dev/api/v1/mcp",
      "headers": {
        "Authorization": "Bearer inova_ai_SEU_TOKEN"
      }
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)

Adicione o servidor HTTP com cabeçalho de autorização:

```json
{
  "mcpServers": {
    "inova-flow": {
      "url": "https://flow.inovacode.dev/api/v1/mcp",
      "headers": {
        "Authorization": "Bearer inova_ai_SEU_TOKEN"
      }
    }
  }
}
```

### Claude Code (CLI)

Registre o servidor MCP remoto via linha de comando:

```bash
claude mcp add --transport http inova-flow https://flow.inovacode.dev/api/v1/mcp \
  --header "Authorization: Bearer inova_ai_SEU_TOKEN"
```

Confirme o registro com:

```bash
claude mcp list
```

### Claude Desktop (`claude_desktop_config.json`)

Use a ponte `mcp-remote` quando o cliente desktop exigir transporte `stdio`:

```json
{
  "mcpServers": {
    "inova-flow": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://flow.inovacode.dev/api/v1/mcp",
        "--header",
        "Authorization:Bearer inova_ai_SEU_TOKEN"
      ]
    }
  }
}
```

## Passo 5: Vincular GitHub aos projetos (opcional)

Para permitir que o agente liste Pull Requests e crie tarefas do GitHub:

1. No **InovaAdmin → Conectores de IA**, clique em **Nova conexão GitHub**.
2. Informe o nome da conexão, organização/usuário dono, Personal Access Token (PAT) do GitHub e segredo opcional de webhook.
3. No formulário **Vincular repositório a um projeto do InovaFlow**, selecione o projeto, informe `owner/repo` e salve.
4. No **InovaFlow**, acesse a aba **GitHub & PRs** de um projeto para sincronizar itens existentes e ativar o auto-vínculo por chave `KEY-N`.

## Passo 6: Validar a conexão com Smoke Test (`curl`)

Consulte metadados e ferramentas habilitadas para o conector:

```bash
curl -sS https://flow.inovacode.dev/api/v1/mcp \
  -H "Authorization: Bearer inova_ai_SEU_TOKEN" | jq
```

Execute o handshake `initialize`:

```bash
curl -sS -X POST https://flow.inovacode.dev/api/v1/mcp \
  -H "Authorization: Bearer inova_ai_SEU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' | jq
```

Liste as ferramentas disponíveis para os escopos do token:

```bash
curl -sS -X POST https://flow.inovacode.dev/api/v1/mcp \
  -H "Authorization: Bearer inova_ai_SEU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | jq
```

Execute uma chamada real para listar projetos do **InovaFlow**:

```bash
curl -sS -X POST https://flow.inovacode.dev/api/v1/mcp \
  -H "Authorization: Bearer inova_ai_SEU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"kanban_list_projects","arguments":{"includeSprints":true}}}' | jq
```

Confirme o retorno JSON-RPC com `"result.isError"` ausente e a lista de projetos no campo `result.content[0].text`.

## Catálogo das 22 ferramentas MCP e escopos

| Ferramenta MCP                         | Escopo obrigatório | Função principal                                                                |
| -------------------------------------- | ------------------ | ------------------------------------------------------------------------------- |
| `kanban_list_projects`                 | `kanban:read`      | Lista projetos, colunas e sprints                                               |
| `kanban_create_project`                | `kanban:write`     | Cria projeto com colunas padrão no InovaFlow                                    |
| `kanban_list_issues`                   | `kanban:read`      | Lista e busca tarefas (aceita query YouTrack)                                   |
| `kanban_get_issue`                     | `kanban:read`      | Lê tarefa, subtarefas, comentários e atividades                                 |
| `kanban_create_issue`                  | `kanban:write`     | Cria tarefa, bug, história, épico ou subtarefa                                  |
| `kanban_update_issue`                  | `kanban:write`     | Atualiza campos ou executa comando rápido                                       |
| `kanban_add_comment`                   | `kanban:write`     | Adiciona comentário em tarefa existente                                         |
| `kanban_manage_sprints`                | `kanban:read`      | Lista sprints (ações de escrita exigem edição no projeto)                       |
| `github_list_project_items`            | `kanban:read`      | Lista repositórios, issues e PRs do projeto                                     |
| `github_link_issue_or_pr`              | `kanban:write`     | Registra/vincula issue ou PR com auto-status `KEY-N`                            |
| `github_create_flow_issue_from_github` | `kanban:write`     | Cria tarefa `KEY-N` a partir de item GitHub                                     |
| `docs_list_spaces`                     | `docs:read`        | Lista espaços do InovaAtlas com métricas e membros opcionais                    |
| `docs_create_space`                    | `docs:write`       | Cria espaço no InovaAtlas com página inicial (somente token de administrador)   |
| `docs_update_space`                    | `docs:write`       | Atualiza metadados e visibilidade de um espaço (somente token de administrador) |
| `docs_delete_space`                    | `docs:write`       | Exclui espaço, páginas e anexos via `confirmKey` (somente token de admin)       |
| `docs_manage_space_members`            | `docs:read`        | Lista, adiciona/edita ou remove membros de espaço (somente token de admin)      |
| `docs_list_pages`                      | `docs:read`        | Lista espaços e páginas do InovaAtlas                                           |
| `docs_upsert_page`                     | `docs:write`       | Cria ou atualiza página Markdown no InovaAtlas                                  |
| `mail_list_threads`                    | `mail:read`        | Consulta mensagens recentes da conta vinculada                                  |
| `calendar_list_events`                 | `calendar:read`    | Lista eventos da agenda vinculada                                               |
| `calendar_create_event`                | `calendar:write`   | Cria evento na agenda da conta vinculada                                        |
| `drive_list_files`                     | `drive:read`       | Lista pastas e arquivos do InovaDrive                                           |

## Passo 7: Rotação de chave, revogação e diagnóstico

- Para trocar uma chave comprometida sem recriar permissões, clique em **Rotacionar chave** no cartão do conector no **InovaAdmin**. A chave anterior para de funcionar imediatamente.
- Para bloquear temporariamente sem perder histórico, clique em **Revogar**. Clique em **Reativar** para restaurar o mesmo hash quando aplicável, ou rotacione a chave.

| Erro observado                                          | Causa provável                           | Ação corretiva                                                        |
| ------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------- |
| Redirecionamento HTTP `302` para `cloudflareaccess.com` | Rota `/api/v1/mcp` bloqueada pelo Access | Configure regra `Bypass` exclusiva no Passo 2                         |
| HTTP `401` (`invalid_connector_token`)                  | Token malformado, incorreto ou excluído  | Confira o prefixo `inova_ai_` ou rotacione a chave no InovaAdmin      |
| HTTP `401` (`connector_revoked`)                        | Conector revogado manualmente            | Reative o conector no InovaAdmin ou crie outro                        |
| HTTP `401` (`connector_expired`)                        | Data `expiresAt` atingida                | Rotacione a chave ou crie conector sem expiração                      |
| HTTP `403` (`account_disabled`)                         | Usuário vinculado desativado             | Reative o usuário no InovaAdmin                                       |
| HTTP `403` (`insufficient_scope`) ou `isError: true`    | Escopo ou acesso ao projeto ausente      | Edite o conector para liberar o escopo e adicione o projeto permitido |
