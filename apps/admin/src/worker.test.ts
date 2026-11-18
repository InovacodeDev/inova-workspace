import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import type { SQLInputValue } from 'node:sqlite';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { app, createApp } from './worker.ts';

function normalizeSqlParam(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.getTime();
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  return JSON.stringify(value);
}

function createSqliteD1(): { d1: D1Database; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  const migrationsDir = join(
    import.meta.dirname,
    '..',
    '..',
    '..',
    'packages',
    'db',
    'drizzle',
    'migrations',
  );
  const migrationFiles = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const file of migrationFiles) {
    const sqlContent = readFileSync(join(migrationsDir, file), 'utf8');
    const statements = sqlContent
      .split('--> statement-breakpoint')
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.length > 0);
    for (const statement of statements) {
      sqlite.exec(statement);
    }
  }

  const createPreparedStatement = (
    query: string,
    boundParams: SQLInputValue[] = [],
  ): D1PreparedStatement => {
    function raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
    function raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
    function raw<T = unknown[]>(options?: {
      columnNames?: boolean;
    }): Promise<[string[], ...T[]] | T[]> {
      const stmt = sqlite.prepare(query);
      stmt.setReturnArrays(true);
      const rows = stmt.all(...boundParams) as unknown as T[];
      if (options?.columnNames) {
        const colNames = stmt.columns().map((col) => col.name);
        return Promise.resolve([colNames, ...rows]);
      }
      return Promise.resolve(rows);
    }

    const statement: D1PreparedStatement = {
      bind(...values: unknown[]) {
        return createPreparedStatement(query, values.map(normalizeSqlParam));
      },
      first<T = unknown>(colName?: string) {
        const stmt = sqlite.prepare(query);
        const row = (stmt.get(...boundParams) as Record<string, unknown> | undefined) ?? null;
        if (!row) return Promise.resolve(null);
        if (colName) return Promise.resolve((row[colName] ?? null) as T | null);
        return Promise.resolve(row as T);
      },
      run<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(query);
        const info = stmt.run(...boundParams);
        const result: D1Result<T> = {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid),
            changed_db: Number(info.changes) > 0,
            changes: Number(info.changes),
          },
        };
        return Promise.resolve(result);
      },
      all<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...boundParams) as unknown as T[];
        const result: D1Result<T> = {
          results: rows,
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
        return Promise.resolve(result);
      },
      raw,
    };

    return statement;
  };

  const d1: D1Database = {
    prepare(query: string) {
      return createPreparedStatement(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        results.push(await stmt.all<T>());
      }
      return results;
    },
    exec(query: string) {
      sqlite.exec(query);
      return Promise.resolve({ count: 1, duration: 0 });
    },
    withSession() {
      return {
        prepare: (query: string) => createPreparedStatement(query),
        batch: async <T = unknown>(statements: D1PreparedStatement[]) => {
          const results: D1Result<T>[] = [];
          for (const stmt of statements) {
            results.push(await stmt.all<T>());
          }
          return results;
        },
        getBookmark: () => null,
      };
    },
    dump() {
      return Promise.resolve(new ArrayBuffer(0));
    },
  };

  return { d1, sqlite };
}

type AdminTestEnv = Env & {
  CF_ACCESS_AUD?: string;
  LOCAL_DEV_AUTH?: string;
  LOCAL_DEV_USER_EMAIL?: string;
};

function createMockEnv(d1: D1Database, overrides: Partial<AdminTestEnv> = {}): AdminTestEnv {
  return {
    DB: d1,
    BUCKET: {} as R2Bucket,
    ASSETS: {
      fetch: () => Promise.resolve(new Response('ok')),
    } as unknown as Fetcher,
    APP_URL: 'https://admin.inovacode.dev',
    ALLOWED_EMAIL_DOMAIN: 'inovacode.dev',
    CF_TEAM_DOMAIN: 'https://inovacode-dev.cloudflareaccess.com',
    ...overrides,
  };
}

function seedUser(options: {
  sqlite: DatabaseSync;
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  status: 'active' | 'pending' | 'disabled';
  withPersonalMailbox?: boolean;
}) {
  const now = Date.now();
  options.sqlite
    .prepare(
      'INSERT INTO users (id, email, name, role, status, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      options.id,
      options.email,
      options.name,
      options.role,
      options.status,
      '$pbkdf2$hash-never-leaked',
      now,
    );

  if (options.withPersonalMailbox) {
    const mailboxId = `mb-${options.id}`;
    options.sqlite
      .prepare(
        'INSERT INTO mailboxes (id, address, display_name, type, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(mailboxId, options.email, options.name, 'personal', now);
    options.sqlite
      .prepare(
        'INSERT INTO mailbox_members (id, mailbox_id, user_id, permission) VALUES (?, ?, ?, ?)',
      )
      .run(`mm-${options.id}`, mailboxId, options.id, 'owner');
  }
}

async function createJwtTestHarness() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'test-key';
  jwk.alg = 'RS256';
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const testApp = createApp({ jwks });

  async function signToken(email: string, sub = 'cf-sub-1'): Promise<string> {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://inovacode-dev.cloudflareaccess.com')
      .setAudience('admin-aud-test')
      .setSubject(sub)
      .setExpirationTime('10m')
      .sign(privateKey);
  }

  return { testApp, signToken };
}

void describe('inovadash admin worker routes', async () => {
  await it('returns public health payload on GET /api/v1/health', async () => {
    const { d1 } = createSqliteD1();
    const response = await app.fetch(
      new Request('https://admin.inovacode.dev/api/v1/health'),
      createMockEnv(d1),
    );
    assert.equal(response.status, 200);
    const body = await response.json<{ ok: boolean; app: string }>();
    assert.deepEqual(body, { ok: true, app: 'inovadash' });
  });

  await it('returns 500 when CF_ACCESS_AUD is missing outside localhost', async () => {
    const { d1 } = createSqliteD1();
    const response = await app.fetch(
      new Request('https://admin.inovacode.dev/api/v1/me'),
      createMockEnv(d1, {
        LOCAL_DEV_AUTH: 'true',
        LOCAL_DEV_USER_EMAIL: 'admin@inovacode.dev',
      }),
    );
    assert.equal(response.status, 500);
  });

  await it('returns 401 when Cloudflare Access token is missing', async () => {
    const { d1 } = createSqliteD1();
    const response = await app.fetch(
      new Request('https://admin.inovacode.dev/api/v1/me'),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(response.status, 401);
  });

  await it('returns 401 and records failure audit log when user is not provisioned (zero auto-provisioning)', async () => {
    const { d1, sqlite } = createSqliteD1();
    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('ghost@inovacode.dev');

    const response = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': token },
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(response.status, 401);

    const userCount = sqlite.prepare('SELECT count(*) AS count FROM users').get() as {
      count: number;
    };
    assert.equal(userCount.count, 0);

    const logRow = sqlite
      .prepare(
        'SELECT actor_email, action, status FROM audit_logs ORDER BY created_at DESC LIMIT 1',
      )
      .get() as { actor_email: string; action: string; status: string } | undefined;
    assert.equal(logRow?.actor_email, 'ghost@inovacode.dev');
    assert.equal(logRow?.action, 'admin.auth.denied');
    assert.equal(logRow?.status, 'failure');
  });

  await it('returns 403 and writes failure audit log for valid member JWT', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'member-1',
      email: 'member@inovacode.dev',
      name: 'Colaborador',
      role: 'member',
      status: 'active',
    });

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('member@inovacode.dev');

    const response = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/overview', {
        headers: { 'cf-access-jwt-assertion': token },
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(response.status, 403);

    const logRow = sqlite
      .prepare(
        'SELECT actor_user_id, actor_email, action, status FROM audit_logs ORDER BY created_at DESC LIMIT 1',
      )
      .get() as
      { actor_user_id: string; actor_email: string; action: string; status: string } | undefined;
    assert.equal(logRow?.actor_user_id, 'member-1');
    assert.equal(logRow?.actor_email, 'member@inovacode.dev');
    assert.equal(logRow?.action, 'admin.auth.denied');
    assert.equal(logRow?.status, 'failure');
  });

  await it('returns 403 and writes failure audit log for disabled admin JWT', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'admin-disabled',
      email: 'oldadmin@inovacode.dev',
      name: 'Admin Inativo',
      role: 'admin',
      status: 'disabled',
    });

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('oldadmin@inovacode.dev');

    const response = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': token },
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(response.status, 403);

    const logRow = sqlite
      .prepare('SELECT action, status FROM audit_logs ORDER BY created_at DESC LIMIT 1')
      .get() as { action: string; status: string } | undefined;
    assert.equal(logRow?.action, 'admin.auth.denied');
    assert.equal(logRow?.status, 'failure');
  });

  await it('blocks last active admin from demoting or disabling themselves with 400', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'admin-1',
      email: 'admin@inovacode.dev',
      name: 'Admin Principal',
      role: 'admin',
      status: 'active',
    });

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('admin@inovacode.dev');

    const demoteRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/accounts/admin-1', {
        method: 'PATCH',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ role: 'member' }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(demoteRes.status, 400);

    const disableRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/accounts/admin-1', {
        method: 'PATCH',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: 'disabled' }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(disableRes.status, 400);

    const stored = sqlite.prepare('SELECT role, status FROM users WHERE id = ?').get('admin-1') as {
      role: string;
      status: string;
    };
    assert.equal(stored.role, 'admin');
    assert.equal(stored.status, 'active');
  });

  await it('returns 409 when creating a shared mailbox duplicating an existing personal mailbox', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'admin-1',
      email: 'admin@inovacode.dev',
      name: 'Admin Principal',
      role: 'admin',
      status: 'active',
      withPersonalMailbox: true,
    });
    seedUser({
      sqlite,
      id: 'user-2',
      email: 'maria@inovacode.dev',
      name: 'Maria Silva',
      role: 'member',
      status: 'active',
      withPersonalMailbox: true,
    });

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('admin@inovacode.dev');

    const conflictRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/shared-mailboxes', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          address: 'maria@inovacode.dev',
          displayName: 'Caixa duplicada',
        }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(conflictRes.status, 409);

    const invalidDomainRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/shared-mailboxes', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          address: 'contato@gmail.com',
          displayName: 'Domínio externo',
        }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(invalidDomainRes.status, 400);
  });

  await it('serves overview, accounts, shared mailboxes, oidc clients, features, and audit logs', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'admin-1',
      email: 'admin@inovacode.dev',
      name: 'Admin Principal',
      role: 'admin',
      status: 'active',
      withPersonalMailbox: true,
    });

    const now = Date.now();
    sqlite
      .prepare(
        'INSERT INTO sso_sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('sess-1', 'admin-1', 'hash-sess-1', now + 3600_000, now);
    sqlite
      .prepare(
        'INSERT INTO threads (id, mailbox_id, subject, last_message_at, message_count) VALUES (?, ?, ?, ?, ?)',
      )
      .run('th-1', 'mb-admin-1', 'Boas-vindas', now, 1);
    sqlite
      .prepare(
        'INSERT INTO messages (id, thread_id, mailbox_id, from_addr, to_json, subject, body_text, body_html, raw_r2_key, folder, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'msg-1',
        'th-1',
        'mb-admin-1',
        'admin@inovacode.dev',
        '["admin@inovacode.dev"]',
        'Boas-vindas',
        'Corpo teste',
        '<p>Corpo teste</p>',
        'mail/raw/mb-admin-1/msg-1.eml',
        'inbox',
        now,
      );
    sqlite
      .prepare(
        'INSERT INTO attachments (id, message_id, filename, mime_type, size_bytes, r2_key) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('att-1', 'msg-1', 'doc.pdf', 'application/pdf', 2048, 'mail/att/doc.pdf');
    sqlite
      .prepare(
        'INSERT INTO files (id, owner_id, name, mime_type, size_bytes, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'file-1',
        'admin-1',
        'manual.pdf',
        'application/pdf',
        4096,
        'drive/admin-1/manual.pdf',
        now,
      );

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('admin@inovacode.dev');
    const authHeaders = {
      'cf-access-jwt-assertion': token,
      'content-type': 'application/json',
    };

    const meRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/me', { headers: authHeaders }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json<{ user: Record<string, unknown> }>();
    assert.equal(meBody.user.email, 'admin@inovacode.dev');
    assert.equal('passwordHash' in meBody.user, false);

    const overviewRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/overview', { headers: authHeaders }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(overviewRes.status, 200);
    const overviewBody = await overviewRes.json<{
      accounts: { total: number; active: number };
      security: { activeSessions: number };
      storage: {
        r2AttachmentBytes: number;
        r2DriveBytes: number;
        byUser: Array<{ userId: string }>;
      };
      traffic: { messagesLast7Days: number; messagesLast30Days: number };
    }>();
    assert.equal(overviewBody.accounts.total, 1);
    assert.equal(overviewBody.accounts.active, 1);
    assert.equal(overviewBody.security.activeSessions, 1);
    assert.equal(overviewBody.storage.r2AttachmentBytes, 2048);
    assert.equal(overviewBody.storage.r2DriveBytes, 4096);
    assert.equal(overviewBody.storage.byUser[0]?.userId, 'admin-1');
    assert.equal(overviewBody.traffic.messagesLast7Days, 1);
    assert.equal(overviewBody.traffic.messagesLast30Days, 1);

    const createAccountRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/accounts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Ana Souza',
          email: 'ana@inovacode.dev',
          recoveryEmail: 'ana.pessoal@gmail.com',
          role: 'member',
        }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(createAccountRes.status, 201);
    const createdAccount = await createAccountRes.json<{
      account: { id: string; email: string; status: string };
      token: string;
      activationUrl: string;
    }>();
    assert.equal(createdAccount.account.email, 'ana@inovacode.dev');
    assert.equal(createdAccount.account.status, 'pending');
    assert.ok(createdAccount.token.length > 10);

    const regenRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/accounts/${createdAccount.account.id}/regenerate-token`,
        { method: 'POST', headers: authHeaders },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(regenRes.status, 200);

    const revokeRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/accounts/admin-1/sessions', {
        method: 'DELETE',
        headers: authHeaders,
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(revokeRes.status, 200);
    const remainingSessions = sqlite
      .prepare('SELECT count(*) AS count FROM sso_sessions WHERE user_id = ?')
      .get('admin-1') as { count: number };
    assert.equal(remainingSessions.count, 0);

    const createMailboxRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/shared-mailboxes', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          address: 'contato@inovacode.dev',
          displayName: 'Contato Geral',
        }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(createMailboxRes.status, 201);
    const createdMailbox = await createMailboxRes.json<{
      mailbox: { id: string; address: string; type: string };
    }>();
    assert.equal(createdMailbox.mailbox.type, 'shared');

    const addMemberRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/shared-mailboxes/${createdMailbox.mailbox.id}/members`,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            userId: createdAccount.account.id,
            permission: 'editor',
          }),
        },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(addMemberRes.status, 200);

    const createOidcRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/oidc-clients', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Claude Team',
          redirectUris: ['https://claude.ai/api/auth/callback'],
        }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(createOidcRes.status, 201);
    const createdOidc = await createOidcRes.json<{
      client: Record<string, unknown>;
      clientSecret: string;
    }>();
    assert.ok(createdOidc.clientSecret.length > 10);
    assert.equal('clientSecretHash' in createdOidc.client, false);

    const listOidcRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/oidc-clients', { headers: authHeaders }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(listOidcRes.status, 200);
    const listedOidc = await listOidcRes.json<{ clients: Array<Record<string, unknown>> }>();
    assert.equal(listedOidc.clients.length, 1);
    assert.equal('clientSecretHash' in (listedOidc.clients[0] ?? {}), false);

    const patchFeatureRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/features/drive', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ enabledGlobally: false }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(patchFeatureRes.status, 200);

    const overrideFeatureRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/accounts/${createdAccount.account.id}/features/drive`,
        {
          method: 'PUT',
          headers: authHeaders,
          body: JSON.stringify({ enabled: true }),
        },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(overrideFeatureRes.status, 200);
    const overrideBody = await overrideFeatureRes.json<{
      features: Array<{ key: string; enabled: boolean; userOverride: boolean | null }>;
    }>();
    const driveFeature = overrideBody.features.find((item) => item.key === 'drive');
    assert.equal(driveFeature?.enabled, true);
    assert.equal(driveFeature?.userOverride, true);

    const auditRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/audit-logs?status=success&limit=20', {
        headers: authHeaders,
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(auditRes.status, 200);
    const auditBody = await auditRes.json<{
      logs: Array<{ action: string; status: string; metadata: Record<string, unknown> }>;
    }>();
    assert.ok(auditBody.logs.length >= 6);
    for (const log of auditBody.logs) {
      assert.equal(JSON.stringify(log).includes(createdOidc.clientSecret), false);
      assert.equal(JSON.stringify(log).includes(createdAccount.token), false);
    }

    const patchMailboxRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/shared-mailboxes/${createdMailbox.mailbox.id}`,
        {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ displayName: 'Atendimento' }),
        },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(patchMailboxRes.status, 200);

    const patchMemberRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/shared-mailboxes/${createdMailbox.mailbox.id}/members/${createdAccount.account.id}`,
        {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ permission: 'viewer' }),
        },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(patchMemberRes.status, 200);

    const deleteMemberRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/shared-mailboxes/${createdMailbox.mailbox.id}/members/${createdAccount.account.id}`,
        { method: 'DELETE', headers: authHeaders },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(deleteMemberRes.status, 200);

    const deleteMailboxRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/shared-mailboxes/${createdMailbox.mailbox.id}`,
        {
          method: 'DELETE',
          headers: authHeaders,
        },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(deleteMailboxRes.status, 200);

    const clearOverrideRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/accounts/${createdAccount.account.id}/features/drive`,
        {
          method: 'PUT',
          headers: authHeaders,
          body: JSON.stringify({ enabled: null }),
        },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(clearOverrideRes.status, 200);
    const clearedBody = await clearOverrideRes.json<{
      features: Array<{ key: string; enabled: boolean; userOverride: boolean | null }>;
    }>();
    const clearedDrive = clearedBody.features.find((item) => item.key === 'drive');
    assert.equal(clearedDrive?.enabled, false);
    assert.equal(clearedDrive?.userOverride, null);

    const deleteOidcRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/oidc-clients/${String(createdOidc.client.id)}`,
        { method: 'DELETE', headers: authHeaders },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(deleteOidcRes.status, 200);

    const page1Res = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/audit-logs?limit=2', {
        headers: authHeaders,
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(page1Res.status, 200);
    const page1Body = await page1Res.json<{
      logs: Array<{ id: string }>;
      nextBefore: string | null;
    }>();
    assert.equal(page1Body.logs.length, 2);
    assert.ok(page1Body.nextBefore);

    const page2Res = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/audit-logs?limit=2&before=${encodeURIComponent(page1Body.nextBefore)}`,
        { headers: authHeaders },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(page2Res.status, 200);
    const page2Body = await page2Res.json<{ logs: Array<{ id: string }> }>();
    assert.equal(page2Body.logs.length, 2);
    assert.notEqual(page2Body.logs[0]?.id, page1Body.logs[0]?.id);
  });

  await it('allows demoting another active admin when two active admins exist and enforces strict local dev admin check', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'admin-1',
      email: 'admin@inovacode.dev',
      name: 'Admin 1',
      role: 'admin',
      status: 'active',
    });
    seedUser({
      sqlite,
      id: 'admin-2',
      email: 'admin2@inovacode.dev',
      name: 'Admin 2',
      role: 'admin',
      status: 'active',
    });

    const localOk = await app.fetch(
      new Request('http://localhost:8789/api/v1/me'),
      createMockEnv(d1, {
        LOCAL_DEV_AUTH: 'true',
        LOCAL_DEV_USER_EMAIL: 'admin@inovacode.dev',
      }),
    );
    assert.equal(localOk.status, 200);

    const localUnprovisioned = await app.fetch(
      new Request('http://localhost:8789/api/v1/me'),
      createMockEnv(d1, {
        LOCAL_DEV_AUTH: 'true',
        LOCAL_DEV_USER_EMAIL: 'missing@inovacode.dev',
      }),
    );
    assert.equal(localUnprovisioned.status, 401);

    const demoteSecond = await app.fetch(
      new Request('http://localhost:8789/api/v1/accounts/admin-2', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'member' }),
      }),
      createMockEnv(d1, {
        LOCAL_DEV_AUTH: 'true',
        LOCAL_DEV_USER_EMAIL: 'admin@inovacode.dev',
      }),
    );
    assert.equal(demoteSecond.status, 200);

    const demoteLast = await app.fetch(
      new Request('http://localhost:8789/api/v1/accounts/admin-1', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'member' }),
      }),
      createMockEnv(d1, {
        LOCAL_DEV_AUTH: 'true',
        LOCAL_DEV_USER_EMAIL: 'admin@inovacode.dev',
      }),
    );
    assert.equal(demoteLast.status, 400);
  });
});
