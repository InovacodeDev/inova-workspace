# Arquitetura: InovaDocs (`docs.inovacode.dev`)

## Visão geral

O **InovaDocs** entrega a base de conhecimento corporativa do InovaWorkspace em `https://docs.inovacode.dev` (porta local `8790`). Ele roda no Worker Cloudflare dedicado `apps/docs` (`@inovamail/docs`) com banco D1 compartilhado `inovacode`, bucket R2 `inovamail-storage` e autenticação via Cloudflare Access.

```
                   ┌───────────────────────────────────────────┐
                   │         Cloudflare Zero Trust             │
                   └──────────────────────┬────────────────────┘
                                          │
                                  docs.inovacode.dev
                                          ▼
                                 ┌─────────────────┐
                                 │    inovadocs    │
                                 │    apps/docs    │
                                 └────────┬────────┘
                                          │
                                          ▼
                   ┌───────────────────────────────────────────┐
                   │  Cloudflare D1: "inovacode"               │
                   │  + R2: "inovamail-storage"                │
                   └───────────────────────────────────────────┘
```

## Decisões arquiteturais

1. **Worker dedicado (`apps/docs`):** isola o bundle de documentação corporativa, utiliza `CF_ACCESS_AUD` próprio para `docs.inovacode.dev` e compartilha identidade, permissões e auditoria no D1 `inovacode`.
2. **Controle por feature flag (`docs`):** a migração `0004` registra a feature `docs` em `app_features`. Toda rota `/api/v1/*` (exceto `/api/v1/health` e `/api/v1/me`) valida `listEffectiveFeaturesForUser` e retorna `403` (`feature_disabled`) quando bloqueada para o usuário.
3. **Provisionamento seguro:** o acesso segue o padrão de `apps/mail`: o primeiro usuário em tabela vazia recebe `admin`, usuários seguintes recebem `member`, e contas com `status === 'disabled'` recebem `403` com evento `docs.auth.denied` em `audit_logs`.
4. **Espaços e permissões:** espaços com visibilidade `workspace` ficam abertos a todos os usuários ativos, enquanto espaços `restricted` exigem registro em `doc_space_members` (`admin`, `editor` ou `viewer`) ou perfil global `admin`.
5. **Versionamento e prevenção de ciclos:** edições de título ou conteúdo Markdown geram nova versão incremental em `doc_page_revisions`. Mudanças de `parentId` validam toda a cadeia ancestral para impedir ciclos na árvore de páginas.
6. **Renderização segura sem HTML bruto:** o cliente converte Markdown em elementos React estruturados (títulos, listas, checklists, tabelas, blocos de código, callouts e links com protocolo validado), sem `dangerouslySetInnerHTML`.

## Modelo de dados (`0004`)

| Tabela                 | Finalidade                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `doc_spaces`           | Espaços de documentação (`key`, nome, ícone, tom e visibilidade).                          |
| `doc_space_members`    | Controle de acesso e papéis (`admin`, `editor`, `viewer`) por espaço.                      |
| `doc_pages`            | Páginas hierárquicas (`parent_id`), conteúdo Markdown, status, labels, bloqueio e lixeira. |
| `doc_page_revisions`   | Histórico imutável de versões por página (`version`, título, conteúdo e resumo).           |
| `doc_page_comments`    | Comentários e revisões ancoradas com estado `resolved`.                                    |
| `doc_page_stars`       | Páginas favoritadas por usuário.                                                           |
| `doc_page_attachments` | Metadados de arquivos anexados no bucket R2 `inovamail-storage`.                           |
