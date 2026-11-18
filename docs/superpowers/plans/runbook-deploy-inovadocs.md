# Runbook de Publicação: InovaDocs (`apps/docs`)

ATENÇÃO: Não publique este Worker com política pública no Cloudflare Zero Trust Access. Restrinja o acesso aos usuários do domínio `@inovacode.dev`.

ATENÇÃO: Não execute reset ou remoção no banco D1 `inovacode` em produção. O banco `inovacode` armazena os dados de todos os aplicativos do workspace.

CUIDADO: Aplique a migration `0004_inovadocs.sql` antes de executar o deploy do Worker `inovadocs`. O aplicativo falha se as tabelas `doc_*` não existirem.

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
| Pacote                 | `@inovamail/docs`                            |
| Worker                 | `inovadocs`                                  |
| Domínio e `APP_URL`    | `https://atlas.inovacode.dev`                |
| Domínio permitido      | `inovacode.dev`                              |
| Time Cloudflare Access | `https://inovacode-dev.cloudflareaccess.com` |
| Binding D1             | `DB` (`inovacode`)                           |
| Binding R2             | `BUCKET` (`inovamail-storage`)               |
| Segredo obrigatório    | `CF_ACCESS_AUD`                              |
| Migration              | `0004_inovadocs.sql`                         |
| Flag no InovaAdmin     | `docs`                                       |

## Passo 1: Verificar bindings e variáveis em `apps/docs/wrangler.jsonc`

Abra `apps/docs/wrangler.jsonc` para leitura. Confirme os valores esperados na tabela abaixo.

| Campo                            | Valor esperado                               |
| -------------------------------- | -------------------------------------------- |
| `name`                           | `inovadocs`                                  |
| `d1_databases[0].binding`        | `DB`                                         |
| `d1_databases[0].database_name`  | `inovacode`                                  |
| `d1_databases[0].database_id`    | `aacb26a0-d87f-4fb2-894a-b22bde2da141`       |
| `d1_databases[0].migrations_dir` | `../../packages/db/drizzle/migrations`       |
| `r2_buckets[0].binding`          | `BUCKET`                                     |
| `r2_buckets[0].bucket_name`      | `inovamail-storage`                          |
| `vars.APP_URL`                   | `https://atlas.inovacode.dev`                |
| `vars.ALLOWED_EMAIL_DOMAIN`      | `inovacode.dev`                              |
| `vars.CF_TEAM_DOMAIN`            | `https://inovacode-dev.cloudflareaccess.com` |

Se o `database_id` do ambiente divergir, atualize `apps/docs/wrangler.jsonc` antes do deploy.

## Passo 2: Aplicar a migration `0004_inovadocs.sql` no D1 remoto

Liste as migrations pendentes no banco D1 `inovacode`.

```bash
pnpm --filter @inovamail/docs exec wrangler d1 migrations list inovacode --remote
```

Aplique a migration `0004_inovadocs.sql` no banco D1 remoto.

```bash
pnpm --filter @inovamail/docs exec wrangler d1 migrations apply inovacode --remote
```

Verifique as tabelas `doc_*` criadas e o registro `docs` em `app_features`.

```bash
pnpm --filter @inovamail/docs exec wrangler d1 execute inovacode --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'doc_%' ORDER BY name;"
pnpm --filter @inovamail/docs exec wrangler d1 execute inovacode --remote --command "SELECT key, enabled_globally FROM app_features WHERE key = 'docs';"
```

Confirme a presença das sete tabelas abaixo no resultado:

- `doc_page_attachments`
- `doc_page_comments`
- `doc_page_revisions`
- `doc_page_stars`
- `doc_pages`
- `doc_space_members`
- `doc_spaces`

## Passo 3: Configurar o Cloudflare Zero Trust Access

Acesse o painel Cloudflare Zero Trust do time `inovacode-dev`.

- Crie uma aplicação `Self-hosted` para o domínio `atlas.inovacode.dev`.
- Crie uma política `Allow` que libere apenas emails do domínio `@inovacode.dev`.
- Copie o valor `Application Audience (AUD) Tag` da aplicação criada.

O backend valida o status do usuário e a flag `docs` em `app_features` por requisição.

## Passo 4: Registrar o segredo `CF_ACCESS_AUD`

Grave o valor `AUD` como segredo do Worker `inovadocs`.

```bash
pnpm --filter @inovamail/docs exec wrangler secret put CF_ACCESS_AUD
```

Liste os segredos do Worker para confirmar o registro sem expor o valor.

```bash
pnpm --filter @inovamail/docs exec wrangler secret list
```

## Passo 5: Executar verificações e publicar o Worker

Execute verificação de tipos, lint, testes e build no workspace.

```bash
pnpm run typecheck
pnpm run lint
pnpm -r --workspace-concurrency=1 test
pnpm run build:docs
```

Se alguma verificação falhar, corrija o erro antes do deploy.

Publique o Worker `inovadocs` na Cloudflare.

```bash
pnpm run deploy:docs
```

## Passo 6: Vincular o domínio personalizado

Acesse o Worker `inovadocs` no painel Cloudflare Workers & Pages.

- Abra `Settings` e selecione `Domains & Routes`.
- Adicione `atlas.inovacode.dev` em `Custom Domains`.
- Aguarde a ativação do registro DNS e do certificado TLS.

## Passo 7: Validar a flag `docs` no InovaAdmin

Acesse `https://admin.inovacode.dev` com uma conta administradora.

- Confirme que a feature flag `docs` está ativa na tabela `app_features`.
- Se a flag `docs` estiver desativada, ative a flag antes dos testes funcionais.

## Passo 8: Validar a publicação em produção

Verifique o endpoint de saúde do Worker publicado.

```bash
curl -i https://atlas.inovacode.dev/api/v1/health
```

Confirme resposta HTTP `200`. Execute o checklist funcional abaixo no navegador:

- Acesse `https://atlas.inovacode.dev` e conclua o login no Cloudflare Access.
- Confirme que a primeira chamada a `/api/v1/me` cria o espaço `GERAL` (`Documentação Geral`).
- Confirme a presença das páginas iniciais `Boas-vindas ao InovaDocs` e `Guia de Arquitetura e Padrões`.
- Crie uma página nova no espaço `GERAL`.
- Edite a página e confirme o novo registro no histórico de revisões.
- Envie e baixe um anexo para validar o bucket R2 `inovamail-storage`.

## Passo 9: Executar rollback em caso de falha

Desative o módulo ou reverta o Worker se ocorrer falha crítica em produção.

### Opção 1: Desativar o módulo no InovaAdmin

- Acesse `https://admin.inovacode.dev`.
- Desative a flag `docs` em `app_features`.

### Opção 2: Reverter o deployment do Worker

Liste os deployments recentes do Worker `inovadocs`.

```bash
pnpm --filter @inovamail/docs exec wrangler deployments list
```

Reverta o Worker para a revisão estável anterior.

```bash
pnpm --filter @inovamail/docs exec wrangler rollback
```

ATENÇÃO: Não remova as tabelas `doc_*` durante o rollback. Mantenha o schema no D1 para preservar os dados existentes.
