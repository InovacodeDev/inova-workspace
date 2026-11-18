# Runbook de Publicação: InovaAdmin (`apps/admin`)

ATENÇÃO: Não libere o domínio `@inovacode.dev` inteiro no Cloudflare Zero Trust Access. Restrinja a política `Allow` apenas aos e-mails de administradores.

ATENÇÃO: Não execute reset ou remoção no banco D1 `inovacode` em produção. O banco `inovacode` armazena os dados de todos os aplicativos do workspace.

CUIDADO: Confirme as migrations `0000` a `0005` aplicadas no banco `inovacode` antes do deploy.

CUIDADO: Não edite arquivos `.env*` reais durante o processo. Configure segredos apenas com o comando `wrangler secret put`.

## Pré-requisitos

- Instale `Node.js 22+` e `pnpm 10+` no ambiente local.
- Autentique a CLI do Wrangler com `pnpm exec wrangler login`.
- Confirme a existência do banco D1 `inovacode` com `database_id` `aacb26a0-d87f-4fb2-894a-b22bde2da141`.
- Confirme a existência do bucket R2 `inovamail-storage`.
- Confirme o acesso ao painel Cloudflare Zero Trust do time `inovacode-dev`.

## Visão geral dos recursos

| Recurso                | Valor                                        |
| ---------------------- | -------------------------------------------- |
| Pacote                 | `@inovamail/admin`                           |
| Worker                 | `inovaadmin`                                 |
| Domínio e `APP_URL`    | `https://admin.inovacode.dev`                |
| Domínio permitido      | `inovacode.dev`                              |
| Time Cloudflare Access | `https://inovacode-dev.cloudflareaccess.com` |
| Binding D1             | `DB` (`inovacode`)                           |
| Binding R2             | `BUCKET` (`inovamail-storage`)               |
| Segredo obrigatório    | `CF_ACCESS_AUD`                              |
| Migrations             | `0000` a `0005`                              |

## Passo 1: Verificar bindings e variáveis em `apps/admin/wrangler.jsonc`

Abra `apps/admin/wrangler.jsonc` para leitura. Confirme os valores esperados na tabela abaixo.

| Campo                            | Valor esperado                               |
| -------------------------------- | -------------------------------------------- |
| `name`                           | `inovaadmin`                                 |
| `d1_databases[0].binding`        | `DB`                                         |
| `d1_databases[0].database_name`  | `inovacode`                                  |
| `d1_databases[0].database_id`    | `aacb26a0-d87f-4fb2-894a-b22bde2da141`       |
| `d1_databases[0].migrations_dir` | `../../packages/db/drizzle/migrations`       |
| `r2_buckets[0].binding`          | `BUCKET`                                     |
| `r2_buckets[0].bucket_name`      | `inovamail-storage`                          |
| `vars.APP_URL`                   | `https://admin.inovacode.dev`                |
| `vars.ALLOWED_EMAIL_DOMAIN`      | `inovacode.dev`                              |
| `vars.CF_TEAM_DOMAIN`            | `https://inovacode-dev.cloudflareaccess.com` |

Se o `database_id` do ambiente divergir, atualize `apps/admin/wrangler.jsonc` antes do deploy.

## Passo 2: Conferir migrations e conta administradora no D1 remoto

Liste as migrations pendentes no banco D1 `inovacode`.

```bash
pnpm --filter @inovamail/admin exec wrangler d1 migrations list inovacode --remote
```

Se houver migration pendente, aplique antes de publicar o Worker.

```bash
pnpm --filter @inovamail/admin exec wrangler d1 migrations apply inovacode --remote
```

Confirme a existência de pelo menos um administrador ativo na tabela `users`.

```bash
pnpm --filter @inovamail/admin exec wrangler d1 execute inovacode --remote --command "SELECT email, role, status FROM users WHERE role = 'admin';"
```

## Passo 3: Executar verificações e publicar o Worker

Execute verificação de tipos, lint, testes e build no workspace.

```bash
pnpm run typecheck
pnpm run lint
pnpm -r --workspace-concurrency=1 test
pnpm --filter @inovamail/admin build
```

Se alguma verificação falhar, corrija o erro antes do deploy.

Publique o Worker `inovaadmin` na Cloudflare.

```bash
pnpm run deploy:admin
```

## Passo 4: Vincular o domínio personalizado

Acesse o Worker `inovaadmin` no painel Cloudflare Workers & Pages.

- Abra `Settings` e selecione `Domains & Routes`.
- Adicione `admin.inovacode.dev` em `Custom Domains`.
- Aguarde a ativação do registro DNS e do certificado TLS.

## Passo 5: Configurar o Cloudflare Zero Trust Access

ATENÇÃO: Não libere o domínio `@inovacode.dev` inteiro na aplicação `admin.inovacode.dev`.

Acesse o painel Cloudflare Zero Trust do time `inovacode-dev`.

- Crie uma aplicação `Self-hosted` para o domínio `admin.inovacode.dev`.
- Crie uma política `Allow` com a regra `Include` -> `Emails` apenas para administradores.
- Salve a aplicação e copie o valor `Application Audience (AUD) Tag` na aba `Overview`.

Opcionalmente, obtenha o `AUD` pelo terminal após ativar o Access no domínio:

```bash
curl -sI https://admin.inovacode.dev | rg -i location
```

Copie o valor hexadecimal de 64 caracteres no parâmetro `kid=<AUD>` da URL retornada.

## Passo 6: Registrar o segredo `CF_ACCESS_AUD`

Grave o valor `AUD` como segredo do Worker `inovaadmin`.

```bash
pnpm --filter @inovamail/admin exec wrangler secret put CF_ACCESS_AUD
```

Liste os segredos do Worker para confirmar o registro sem expor o valor.

```bash
pnpm --filter @inovamail/admin exec wrangler secret list
```

## Passo 7: Validar a publicação em produção

Execute o checklist abaixo após publicar o Worker e configurar o segredo `CF_ACCESS_AUD`:

- Acesse `https://admin.inovacode.dev` com uma conta administradora autenticada no Access.
- Confirme no navegador ou via sessão autenticada que `GET /api/v1/health` retorna HTTP `200`.
- Valide métricas em Visão geral, usuários em Contas e caixas em Caixas compartilhadas.
- Valide a listagem em Clientes OIDC e os registros em Logs de auditoria.
- Confirme em Feature flags os módulos `mail`, `calendar`, `drive`, `sso`, `dash`, `docs` e `kanban`.
- Confirme que usuário com `role = 'member'` recebe bloqueio do Access ou HTTP `403`.

## Passo 8: Executar rollback em caso de falha

Reverta o deployment do Worker se ocorrer falha crítica em produção.

Liste os deployments recentes do Worker `inovaadmin`.

```bash
pnpm --filter @inovamail/admin exec wrangler deployments list
```

Reverta o Worker para a revisão estável anterior.

```bash
pnpm --filter @inovamail/admin exec wrangler rollback
```

ATENÇÃO: Não remova tabelas nem altere registros da tabela `users` durante o rollback.
