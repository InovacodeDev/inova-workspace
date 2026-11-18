# Runbook de Conexão ao GitHub (`InovaAdmin` / `InovaFlow`)

ATENÇÃO: Nunca registre Personal Access Tokens (`ghp_...`, `github_pat_...`) ou segredos de webhook em código, commits ou logs. O **InovaAdmin** mascara o token na interface (`tokenMask`) e omite segredos nas respostas da API e em `audit_logs`.

ATENÇÃO: Gere um Fine-grained Personal Access Token com escopo restrito aos repositórios necessários e apenas permissões de leitura (`Metadata`, `Issues` e `Pull requests`). Conceder acesso excessivo amplia o impacto em caso de vazamento.

CUIDADO: Aplique a migration `0007_github_integration.sql` no banco D1 `inovacode` (`pnpm run db:migrate` local ou `pnpm run db:migrate:remote` produção) antes de cadastrar conexões GitHub. O Worker retorna erro se as tabelas `github_*` não existirem.

CUIDADO: Inclua a chave da tarefa (`KEY-N`, exemplo: `FLOW-12` ou `feat/flow-12-oauth`) no título do Pull Request/Issue ou no nome da branch para acionar o auto-vínculo durante a sincronização.

## Pré-requisitos

- Instale `Node.js 22+` e `pnpm 10+` no ambiente local.
- Confirme que a migration `0007_github_integration.sql` foi aplicada no D1 `inovacode`.
- Confirme acesso administrativo (`role = admin`) em `https://admin.inovacode.dev` (`http://localhost:8789` local).
- Confirme acesso ao painel **InovaFlow** em `https://flow.inovacode.dev` (`http://localhost:8791` local).
- Tenha um projeto criado no **InovaFlow** com chave definida (exemplo: `FLOW`, `APP`, `API`).

## Visão geral da integração

| Recurso                        | Valor                                                              |
| ------------------------------ | ------------------------------------------------------------------ |
| Painel de conexões (Admin)     | `https://admin.inovacode.dev` → aba `Conectores de IA`             |
| Painel por projeto (InovaFlow) | `https://flow.inovacode.dev` → aba `GitHub & PRs`                  |
| API padrão do GitHub           | `https://api.github.com`                                           |
| Tabelas D1 envolvidas          | `github_connections`, `github_project_repos`, `github_issue_links` |
| Rotas REST (InovaAdmin)        | `/api/v1/github-connections`, `/api/v1/github-project-repos`       |
| Rotas REST (InovaFlow)         | `/api/v1/projects/:projectId/github/*`, `/api/v1/github/links/*`   |
| Servidor MCP                   | `https://flow.inovacode.dev/api/v1/mcp`                            |

## Passo 1: Gerar um Personal Access Token (PAT) no GitHub

Escolha entre token granular (recomendado) ou clássico nas configurações da conta ou organização no GitHub.

### Opção A: Fine-grained Personal Access Token (recomendado)

1. Acesse **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. Clique em **Generate new token**.
3. Selecione **Resource owner** com a organização ou usuário dono dos repositórios.
4. Em **Repository access**, selecione **Only select repositories** e marque os repositórios das aplicações, ou selecione **All repositories**.
5. Em **Repository permissions**, conceda apenas:
   - `Metadata`: `Read-only` (obrigatório pelo GitHub);
   - `Issues`: `Read-only`;
   - `Pull requests`: `Read-only`.
6. Defina a expiração, gere o token e copie o valor (`github_pat_...`).

### Opção B: Classic Personal Access Token

1. Acesse **GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)**.
2. Clique em **Generate new token (classic)**.
3. Marque o escopo `repo` para repositórios privados ou `public_repo` para repositórios públicos.
4. Gere o token e copie o valor (`ghp_...`).

## Passo 2: Cadastrar a conexão GitHub no InovaAdmin

1. Acesse `https://admin.inovacode.dev` (ou `http://localhost:8789` local).
2. Abra a aba **Conectores de IA** no menu lateral.
3. Role até a seção **Integração com GitHub** e clique em **Nova conexão GitHub**.
4. Preencha os campos do formulário:
   - **Nome da conexão**: identificação legível (exemplo: `Inovacode GitHub Org`).
   - **Organização ou usuário GitHub**: dono padrão dos repositórios (exemplo: `inovacode`).
   - **Token GitHub (PAT / Fine-grained)**: cole o token gerado no Passo 1.
   - **Webhook Secret (opcional)**: preencha se desejar armazenar segredo de webhook associado à conexão.
5. Clique em **Salvar conexão**.
6. Confirme que a conexão aparece com badge **Ativa** e token mascarado (exemplo: `ghp_••••abcd`).

## Passo 3: Vincular repositórios aos projetos do InovaFlow

Você pode vincular um repositório pelo painel administrativo global ou diretamente dentro de cada projeto.

### Opção A: Pelo InovaAdmin

1. Na seção **Integração com GitHub**, localize **Vincular repositório a um projeto do InovaFlow**.
2. Selecione o **Projeto InovaFlow** alvo.
3. Informe o repositório no formato `owner/repo` ou URL completa (exemplo: `inovacode/inova-workspace` ou `https://github.com/inovacode/inova-workspace`).
4. Confirme a branch padrão (`main`), as opções de auto-link/auto-status e salve o vínculo.

### Opção B: Pelo InovaFlow (por projeto)

1. Acesse `https://flow.inovacode.dev` (ou `http://localhost:8791` local) e selecione o projeto.
2. Abra a aba **GitHub & PRs** no menu lateral do projeto.
3. Clique em **Vincular repositório**.
4. Informe **Repositório GitHub (`owner/repo` ou URL)**, conexão GitHub ativa e branch padrão (`main`).
5. Marque **Auto-link por `KEY-N`** e **Auto-status PR** conforme necessidade e confirme.

## Passo 4: Sincronizar Issues e Pull Requests (`KEY-N`)

1. Na aba **GitHub & PRs** do projeto no **InovaFlow**, clique em **Sincronizar GitHub**.
2. O Worker consulta os últimos 30 itens de `/issues` e `/pulls` (`state=all`) na API do GitHub para cada repositório vinculado com conexão ativa.
3. Quando **Auto-link `KEY-N`** está ativo no repositório, o sistema extrai padrões `[A-Z][A-Z0-9]{1,9}-\d+` do título e do nome da branch (insensível a maiúsculas, exemplo: `feat/flow-12-oauth` vincula `FLOW-12`).
4. Quando **Auto-status PR** está ativo no repositório, o estado do item no GitHub atualiza o status da tarefa no **InovaFlow** e grava evento no histórico (`kanban_issue_activities`):

| Item no GitHub | Estado no GitHub | Status anterior permitido           | Novo status no InovaFlow |
| -------------- | ---------------- | ----------------------------------- | ------------------------ |
| Pull Request   | `open`           | `backlog`, `todo` ou `in_progress`  | `in_review`              |
| Pull Request   | `merged`         | Qualquer status diferente de `done` | `done`                   |
| Issue GitHub   | `closed`         | Qualquer status diferente de `done` | `done`                   |

## Passo 5: Fluxos manuais, detalhe da tarefa e MCP

### Converter item do GitHub em tarefa no InovaFlow

1. Na lista **Issues & Pull Requests** da aba **GitHub & PRs**, localize um item sem tarefa vinculada.
2. Para vincular a uma tarefa existente, selecione a chave no seletor da linha.
3. Para criar uma nova tarefa `KEY-N` preenchida com título, descrição e label `github`, clique em **Criar tarefa**.

### Vincular ou desvincular dentro da tarefa

1. Abra qualquer tarefa no quadro ou lista do **InovaFlow** ([IssueDetailModal.tsx](file:///Users/titorm/Inovacode/inova-workspace/apps/kanban/src/web/components/IssueDetailModal.tsx)).
2. Localize o cartão **GitHub — Issues & Pull Requests**.
3. Clique em **Vincular PR / Issue** para registrar ou associar um PR/Issue por repositório, número, título, estado e branch.
4. Para remover a associação sem excluir o item sincronizado, clique no botão de desvincular ao lado do item.

### Usar via Servidor MCP (`inova-workspace-mcp`)

Com um conector de IA válido (`kanban:read` e `kanban:write`), os agentes consultam e vinculam itens GitHub via JSON-RPC em `https://flow.inovacode.dev/api/v1/mcp`:

```bash
curl -sS -X POST https://flow.inovacode.dev/api/v1/mcp \
  -H "Authorization: Bearer inova_ai_SEU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"github_list_project_items","arguments":{"projectKey":"FLOW"}}}' | jq
```

```bash
curl -sS -X POST https://flow.inovacode.dev/api/v1/mcp \
  -H "Authorization: Bearer inova_ai_SEU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"github_link_issue_or_pr","arguments":{"projectKey":"FLOW","repoFullName":"inovacode/inova-workspace","kind":"pull_request","number":42,"title":"feat(FLOW-12): integrar github","state":"open","branchName":"feat/flow-12-oauth"}}}' | jq
```

Para converter um item listado em tarefa do **InovaFlow**, chame `github_create_flow_issue_from_github` informando `linkId`, `type` e `priority`.

## Passo 6: Diagnóstico de problemas

| Sintoma observado                            | Causa provável                                                        | Ação corretiva                                                              |
| -------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Botão **Sincronizar GitHub** desabilitado    | Nenhuma conexão GitHub com status `Ativa`                             | Cadastre ou reative uma conexão no Passo 2                                  |
| Erro HTTP `502` com `HTTP 401` do GitHub     | PAT expirado, revogado ou mal copiado                                 | Gere novo PAT no Passo 1 e atualize a conexão no InovaAdmin                 |
| Erro HTTP `502` com `HTTP 403` ou `HTTP 404` | Repositório privado sem permissão no PAT ou nome errado               | Confirme `owner/repo` e permissões `Issues`/`Pull requests` no token        |
| PR sincronizado mas não vinculou tarefa      | Título e branch sem `CHAVE-NUMERO` exato ou chave de outro projeto    | Ajuste o título/branch para incluir `KEY-N` ou vincule manualmente na linha |
| PR `merged` não moveu tarefa para `done`     | Opção `autoMoveStatus` desativada no vínculo ou sem conexão vinculada | Recrie o vínculo do repositório com **Auto-status PR** ativado              |
