# Runbook: Migração D1 `inovamail-db` para `inovacode`

ATENÇÃO: Não apague o banco `inovamail-db` antes de validar contagens e publicar os dois Workers.
CUIDADO: Execute este procedimento em janela de manutenção para evitar novas gravações após o export.

## Pré-requisitos

- Instale e autentique o Wrangler CLI na conta Cloudflare alvo.
- Execute todos os comandos deste runbook dentro do diretório `apps/workspace`.
- Verifique que as migrações `0000` a `0003` estão em `packages/db/drizzle/migrations`.

## Passo 1: Exportar o banco remoto atual

Exporte todos os dados e o histórico de migrações do banco `inovamail-db` a partir de `apps/workspace`.

```bash
wrangler d1 export inovamail-db --remote --output=./backup-inovamail-db.sql
```

Confirme que o arquivo `apps/workspace/backup-inovamail-db.sql` existe e possui conteúdo válido.

## Passo 2: Criar o banco `inovacode` e atualizar os IDs

Crie o novo banco Cloudflare D1 chamado `inovacode`.

```bash
wrangler d1 create inovacode
```

Anote o valor de `database_id` retornado pelo comando.

Atualize o campo `"database_id"` nos dois arquivos abaixo antes de publicar os Workers:

- `apps/workspace/wrangler.jsonc`
- `apps/admin/wrangler.jsonc`

Mantenha os campos abaixo inalterados nos dois arquivos:

- `"binding": "DB"`
- `"database_name": "inovacode"`
- `"migrations_dir": "../../packages/db/drizzle/migrations"`

## Passo 3: Importar os dados no banco `inovacode`

Importe o arquivo exportado no novo banco remoto `inovacode`.

```bash
wrangler d1 execute inovacode --remote --file=./backup-inovamail-db.sql
```

Se o comando retornar erro de execução SQL, interrompa o procedimento e corrija antes de continuar.

## Passo 4: Aplicar as migrações Drizzle pendentes

Aplique as migrações compartilhadas de `packages/db/drizzle/migrations` no banco `inovacode`.

```bash
wrangler d1 migrations apply inovacode --remote
```

Execute este comando em `apps/workspace` para usar `"migrations_dir": "../../packages/db/drizzle/migrations"`.

Confirme que a migração `0003` foi aplicada sem erros.

## Passo 5: Conferir integridade das tabelas antes do deploy

Compare a contagem de registros entre `inovamail-db` e `inovacode` para todas as tabelas críticas:

- `users`
- `mailboxes`
- `messages`
- `oidc_clients`
- `passkeys`

Execute a consulta abaixo nos dois bancos:

```bash
wrangler d1 execute inovamail-db --remote --command="SELECT 'users' AS tbl, COUNT(*) AS total FROM users UNION ALL SELECT 'mailboxes', COUNT(*) FROM mailboxes UNION ALL SELECT 'messages', COUNT(*) FROM messages UNION ALL SELECT 'oidc_clients', COUNT(*) FROM oidc_clients UNION ALL SELECT 'passkeys', COUNT(*) FROM passkeys;"

wrangler d1 execute inovacode --remote --command="SELECT 'users' AS tbl, COUNT(*) AS total FROM users UNION ALL SELECT 'mailboxes', COUNT(*) FROM mailboxes UNION ALL SELECT 'messages', COUNT(*) FROM messages UNION ALL SELECT 'oidc_clients', COUNT(*) FROM oidc_clients UNION ALL SELECT 'passkeys', COUNT(*) FROM passkeys;"
```

Verifique também o seed de `app_features` em `inovacode`:

```bash
wrangler d1 execute inovacode --remote --command="SELECT key, enabled_globally FROM app_features ORDER BY key;"
```

Se todas as contagens forem iguais e `app_features` listar os cinco módulos, publique ambos os Workers (`apps/workspace` e `apps/admin`).

Se alguma contagem divergir, não publique os Workers e restaure a referência para `inovamail-db`.

## Pós-migração e limpeza

ATENÇÃO: Remova `apps/workspace/backup-inovamail-db.sql` da máquina local após validar produção para evitar exposição de dados.
Mantenha `inovamail-db` como backup frio por pelo menos sete dias após a publicação.
