# Runbook: Migração D1 `inovamail-db` para `inovacode`

ATENÇÃO: Não apague o banco `inovamail-db` antes de validar contagens e publicar os dois Workers.
CUIDADO: Execute este procedimento em janela de manutenção para evitar novas gravações após o export.

## Pré-requisitos

- Instale e autentique o Wrangler CLI na conta Cloudflare alvo.
- Execute os comandos `wrangler` dos Passos 1 a 5 dentro do diretório `apps/mail`.
- Verifique que as migrações `0000` a `0003` estão em `packages/db/drizzle/migrations`.

## Passo 1: Exportar o schema e os dados do banco remoto atual

Exporte o schema e os dados em três ondas topológicas a partir de `apps/mail`. Esse formato evita erros de chave estrangeira na importação remota.

```bash
wrangler d1 export inovamail-db --remote --no-data -y --output=./schema-inovamail-db.sql
wrangler d1 export inovamail-db --remote --no-schema -y --table=d1_migrations --table=users --table=mailboxes --table=oidc_signing_keys --table=app_features --output=./wave1.sql
wrangler d1 export inovamail-db --remote --no-schema -y --table=mailbox_members --table=threads --table=user_settings --table=calendars --table=activation_tokens --table=auth_challenges --table=oidc_clients --table=passkeys --table=sso_sessions --output=./wave2.sql
wrangler d1 export inovamail-db --remote --no-schema -y --table=messages --table=oidc_auth_codes --table=oidc_access_tokens --output=./wave3.sql
```

Confirme que os quatro arquivos SQL existem em `apps/mail`. Se outras tabelas tiverem dados, adicione `--table=<tabela>` na onda posterior às tabelas pai.

## Passo 2: Criar o banco `inovacode` e atualizar os IDs

Crie o novo banco Cloudflare D1 chamado `inovacode`.

```bash
wrangler d1 create inovacode
```

Anote o valor de `database_id` retornado pelo comando (neste ambiente: `aacb26a0-d87f-4fb2-894a-b22bde2da141`).

Atualize o campo `"database_id"` nos quatro arquivos abaixo antes de publicar os Workers:

- `apps/mail/wrangler.jsonc`
- `apps/admin/wrangler.jsonc`
- `apps/docs/wrangler.jsonc`
- `apps/kanban/wrangler.jsonc`

Mantenha os campos abaixo inalterados nos quatro arquivos:

- `"binding": "DB"`
- `"database_name": "inovacode"`
- `"migrations_dir": "../../packages/db/drizzle/migrations"`

## Passo 3: Importar schema e dados no banco `inovacode`

Importe o schema primeiro e execute as três ondas de dados em ordem sequencial.

```bash
wrangler d1 execute inovacode --remote -y --file=./schema-inovamail-db.sql
wrangler d1 execute inovacode --remote -y --file=./wave1.sql
wrangler d1 execute inovacode --remote -y --file=./wave2.sql
wrangler d1 execute inovacode --remote -y --file=./wave3.sql
```

Se algum comando retornar erro de execução SQL, interrompa o procedimento e corrija antes de continuar.

## Passo 4: Aplicar as migrações Drizzle pendentes

Aplique as migrações compartilhadas de `packages/db/drizzle/migrations` no banco `inovacode`.

```bash
wrangler d1 migrations apply inovacode --remote
```

Execute este comando em `apps/mail` para usar `"migrations_dir": "../../packages/db/drizzle/migrations"`.

Confirme que as migrações `0000` a `0005` foram aplicadas sem erros.

## Passo 5: Conferir integridade das tabelas antes do deploy

Compare a contagem de registros entre `inovamail-db` e `inovacode` para todas as tabelas críticas:

- `users`
- `mailboxes`
- `messages`
- `oidc_clients`
- `passkeys`

Execute a consulta escalar abaixo nos dois bancos para evitar o limite de termos compostos do SQLite:

```bash
wrangler d1 execute inovamail-db --remote --command="SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM mailboxes) AS mailboxes, (SELECT COUNT(*) FROM messages) AS messages, (SELECT COUNT(*) FROM oidc_clients) AS oidc_clients, (SELECT COUNT(*) FROM passkeys) AS passkeys, (SELECT COUNT(*) FROM d1_migrations) AS d1_migrations;"

wrangler d1 execute inovacode --remote --command="SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM mailboxes) AS mailboxes, (SELECT COUNT(*) FROM messages) AS messages, (SELECT COUNT(*) FROM oidc_clients) AS oidc_clients, (SELECT COUNT(*) FROM passkeys) AS passkeys, (SELECT COUNT(*) FROM d1_migrations) AS d1_migrations;"
```

Verifique também o seed de `app_features` em `inovacode`:

```bash
wrangler d1 execute inovacode --remote --command="SELECT key, enabled_globally FROM app_features ORDER BY key;"
```

Se todas as contagens forem iguais e `app_features` listar os sete módulos, publique ambos os Workers (`apps/mail` e `apps/admin`).

Se alguma contagem divergir, não publique os Workers e restaure a referência para `inovamail-db`.

## Passo 6: Configurar Custom Domain e Cloudflare Access para `admin.inovacode.dev`

ATENÇÃO: Não libere o domínio `@inovacode.dev` inteiro na política de acesso do InovaAdmin.

1. Acesse o Cloudflare Dashboard e abra **Workers & Pages** -> `inovaadmin` -> **Settings** -> **Domains & Routes**.
2. Clique em **Add** -> **Custom Domain** e informe `admin.inovacode.dev`.
3. Acesse **Cloudflare Zero Trust** -> **Access** -> **Applications** e clique em **Add an application**.
4. Selecione **Self-hosted** e configure o Application Domain como `admin.inovacode.dev`.
5. Crie uma política com ação **Allow**.
6. Adicione a regra **Include** -> **Emails** e liste apenas os e-mails dos administradores.
7. Salve a aplicação e copie o valor de **Application Audience (AUD) Tag**.
8. Confirme que `CF_TEAM_DOMAIN` em `apps/admin/wrangler.jsonc` aponta para `https://inovacode-dev.cloudflareaccess.com`.

## Passo 7: Configurar o segredo `CF_ACCESS_AUD` no Worker `inovaadmin`

Cada Worker valida um Audience próprio no Cloudflare Access.

1. Execute o comando abaixo na raiz do monorepo:

```bash
pnpm --filter @inovamail/admin exec wrangler secret put CF_ACCESS_AUD
```

2. Cole o **Application Audience (AUD) Tag** da aplicação `admin.inovacode.dev` quando o Wrangler solicitar o valor.
3. Confirme que o Worker `inovamail` mantém o próprio `CF_ACCESS_AUD` configurado para `mail.inovacode.dev`.

## Passo 8: Publicar os Workers na ordem correta

Execute os comandos `pnpm` abaixo na raiz do monorepo.

1. Confirme que as migrações `0000` a `0003` estão aplicadas no banco remoto `inovacode`.
2. Confirme que `database_id` em `apps/mail/wrangler.jsonc` e `apps/admin/wrangler.jsonc` aponta para `inovacode`.
3. Publique o Worker `inovamail` primeiro na raiz do monorepo:

```bash
pnpm run deploy
```

4. Publique o Worker `inovaadmin` em seguida na raiz do monorepo:

```bash
pnpm run deploy:admin
```

5. Para deploys futuros na raiz do monorepo, execute:

```bash
pnpm run deploy:all
```

## Passo 9: Validar integração OIDC e permissões de administrador

O InovaAdmin autentica administradores pelo JWT do Cloudflare Access e pela tabela `users` (`role = 'admin'` e `status = 'active'`).
O InovaAdmin não exige um cliente OIDC separado na tabela `oidc_clients`.

Se clientes externos usam SSO via InovaMail, execute o comando abaixo dentro de `apps/mail` ou `apps/admin` para listar `oidc_clients`:

```bash
wrangler d1 execute inovacode --remote --command="SELECT id, name, redirect_uris_json FROM oidc_clients ORDER BY name;"
```

## Passo 10: Checklist de verificação em produção

Confirme todos os itens abaixo após publicar os dois Workers:

- `GET https://mail.inovacode.dev/api/v1/health` retorna HTTP 200.
- `GET https://admin.inovacode.dev/api/v1/health` retorna HTTP 200.
- Usuário comum (`role = 'member'`) recebe bloqueio no Cloudflare Access ou HTTP 403 em `https://admin.inovacode.dev/api/v1/me`.
- Administrador listado na política do Cloudflare Access abre `https://admin.inovacode.dev` sem erro de console.
- Métricas, contas, caixas compartilhadas, feature flags e logs de auditoria carregam com dados do banco `inovacode`.
- Alteração de feature flag em `https://admin.inovacode.dev` reflete em `enabledFeatures` de `https://mail.inovacode.dev/api/v1/me`.

## Pós-migração e limpeza

ATENÇÃO: Remova `apps/mail/schema-inovamail-db.sql` e `apps/mail/wave*.sql` da máquina local após validar produção para evitar exposição de dados.
Mantenha `inovamail-db` como backup frio por pelo menos sete dias após a publicação.
