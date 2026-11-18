# Runbook de Publicação: InovaKanban (`apps/kanban`)

ATENÇÃO: Não publique este Worker com política pública no Cloudflare Zero Trust Access. Restrinja o acesso aos usuários do domínio `@inovacode.dev`.

ATENÇÃO: Não execute reset ou remoção no banco D1 `inovacode` em produção. O banco `inovacode` armazena os dados de todos os aplicativos do workspace.

CUIDADO: Aplique a migration `0005_inovakanban.sql` antes de executar o deploy do Worker `inovakanban`. O aplicativo falha se as tabelas `kanban_*` não existirem.

CUIDADO: Aplique a migration `0004_inovadocs.sql` antes da migration `0005_inovakanban.sql`. O Drizzle executa as migrations em ordem numérica sequencial.

CUIDADO: Não edite arquivos `.env*` reais durante o processo. Configure segredos apenas com o comando `wrangler secret put`.

## Pré-requisitos

- Instale `Node.js 22+` e `pnpm 10+` no ambiente local.
- Autentique a CLI do Wrangler com `pnpm exec wrangler login`.
- Confirme a existência do banco D1 `inovacode` com `database_id` `aacb26a0-d87f-4fb2-894a-b22bde2da141`.
- Confirme a existência do bucket R2 `inovamail-storage`.
- Confirme o acesso ao painel Cloudflare Zero Trust do time `inovacode-dev`.
- Confirme que os Workers `inovamail` e `inovaadmin` operam no mesmo banco D1.

## Visão geral dos recursos

| Recurso                | Valor                                        |
| ---------------------- | -------------------------------------------- |
| Pacote                 | `@inovamail/kanban`                          |
| Worker                 | `inovakanban`                                |
| Domínio e `APP_URL`    | `https://kanban.inovacode.dev`               |
| Domínio permitido      | `inovacode.dev`                              |
| Time Cloudflare Access | `https://inovacode-dev.cloudflareaccess.com` |
| Binding D1             | `DB` (`inovacode`)                           |
| Binding R2             | `BUCKET` (`inovamail-storage`)               |
| Segredo obrigatório    | `CF_ACCESS_AUD`                              |
| Migration              | `0005_inovakanban.sql`                       |
| Flag no InovaAdmin     | `kanban`                                     |

## Passo 1: Verificar bindings e variáveis em `apps/kanban/wrangler.jsonc`

Abra `apps/kanban/wrangler.jsonc` para leitura. Confirme os valores esperados na tabela abaixo.

| Campo                            | Valor esperado                               |
| -------------------------------- | -------------------------------------------- |
| `name`                           | `inovakanban`                                |
| `d1_databases[0].binding`        | `DB`                                         |
| `d1_databases[0].database_name`  | `inovacode`                                  |
| `d1_databases[0].database_id`    | `aacb26a0-d87f-4fb2-894a-b22bde2da141`       |
| `d1_databases[0].migrations_dir` | `../../packages/db/drizzle/migrations`       |
| `r2_buckets[0].binding`          | `BUCKET`                                     |
| `r2_buckets[0].bucket_name`      | `inovamail-storage`                          |
| `vars.APP_URL`                   | `https://kanban.inovacode.dev`               |
| `vars.ALLOWED_EMAIL_DOMAIN`      | `inovacode.dev`                              |
| `vars.CF_TEAM_DOMAIN`            | `https://inovacode-dev.cloudflareaccess.com` |

Se o `database_id` do ambiente divergir, atualize `apps/kanban/wrangler.jsonc` antes do deploy.

## Passo 2: Aplicar a migration `0005_inovakanban.sql` no D1 remoto

Liste as migrations pendentes no banco D1 `inovacode`.

```bash
pnpm --filter @inovamail/kanban exec wrangler d1 migrations list inovacode --remote
```

Aplique a migration `0005_inovakanban.sql` no banco D1 remoto.

```bash
pnpm --filter @inovamail/kanban exec wrangler d1 migrations apply inovacode --remote
```

Verifique as tabelas `kanban_*` criadas e o registro `kanban` em `app_features`.

```bash
pnpm --filter @inovamail/kanban exec wrangler d1 execute inovacode --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'kanban_%' ORDER BY name;"
pnpm --filter @inovamail/kanban exec wrangler d1 execute inovacode --remote --command "SELECT key, enabled_globally FROM app_features WHERE key = 'kanban';"
```

Confirme a presença das sete tabelas abaixo no resultado:

- `kanban_columns`
- `kanban_issue_activities`
- `kanban_issue_comments`
- `kanban_issues`
- `kanban_project_members`
- `kanban_projects`
- `kanban_sprints`

## Passo 3: Configurar o Cloudflare Zero Trust Access

Acesse o painel Cloudflare Zero Trust do time `inovacode-dev`.

- Crie uma aplicação `Self-hosted` para o domínio `kanban.inovacode.dev`.
- Crie uma política `Allow` que libere apenas emails do domínio `@inovacode.dev`.
- Copie o valor `Application Audience (AUD) Tag` da aplicação criada.

O backend valida o status do usuário e a flag `kanban` em `app_features` por requisição.

## Passo 4: Registrar o segredo `CF_ACCESS_AUD`

Grave o valor `AUD` como segredo do Worker `inovakanban`.

```bash
pnpm --filter @inovamail/kanban exec wrangler secret put CF_ACCESS_AUD
```

Liste os segredos do Worker para confirmar o registro sem expor o valor.

```bash
pnpm --filter @inovamail/kanban exec wrangler secret list
```

## Passo 5: Executar verificações e publicar o Worker

Execute verificação de tipos, lint, testes e build no workspace.

```bash
pnpm run typecheck
pnpm run lint
pnpm -r --workspace-concurrency=1 test
pnpm run build:kanban
```

Se alguma verificação falhar, corrija o erro antes do deploy.

Publique o Worker `inovakanban` na Cloudflare.

```bash
pnpm run deploy:kanban
```

## Passo 6: Vincular o domínio personalizado

Acesse o Worker `inovakanban` no painel Cloudflare Workers & Pages.

- Abra `Settings` e selecione `Domains & Routes`.
- Adicione `kanban.inovacode.dev` em `Custom Domains`.
- Aguarde a ativação do registro DNS e do certificado TLS.

## Passo 7: Validar a flag `kanban` no InovaAdmin

Acesse `https://admin.inovacode.dev` com uma conta administradora.

- Confirme que a feature flag `kanban` está ativa na tabela `app_features`.
- Se a flag `kanban` estiver desativada, ative a flag antes dos testes funcionais.

## Passo 8: Validar a publicação em produção

Verifique o endpoint de saúde do Worker publicado.

```bash
curl -i https://kanban.inovacode.dev/api/v1/health
```

Confirme resposta HTTP `200`. Execute o checklist funcional abaixo no navegador:

- Acesse `https://kanban.inovacode.dev` e conclua o login no Cloudflare Access.
- Confirme que a primeira chamada a `/api/v1/me` cria o projeto `INOVA` (`InovaWorkspace Core`).
- Confirme cinco colunas, `Sprint 1 — Lançamento Docs & Kanban` e issues `INOVA-1` até `INOVA-4`.
- Crie a issue `INOVA-5` e valide a movimentação entre colunas no quadro.
- Execute um comando na barra de comandos estilo YouTrack na issue `INOVA-5`.
- Valide a visualização de backlog, o ciclo da sprint e os gráficos de métricas.

## Passo 9: Executar rollback em caso de falha

Desative o módulo ou reverta o Worker se ocorrer falha crítica em produção.

### Opção 1: Desativar o módulo no InovaAdmin

- Acesse `https://admin.inovacode.dev`.
- Desative a flag `kanban` em `app_features`.

### Opção 2: Reverter o deployment do Worker

Liste os deployments recentes do Worker `inovakanban`.

```bash
pnpm --filter @inovamail/kanban exec wrangler deployments list
```

Reverta o Worker para a revisão estável anterior.

```bash
pnpm --filter @inovamail/kanban exec wrangler rollback
```

ATENÇÃO: Não remova as tabelas `kanban_*` durante o rollback. Mantenha o schema no D1 para preservar os dados existentes.
