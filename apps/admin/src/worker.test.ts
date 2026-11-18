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

  const runBatch = async <T = unknown>(statements: D1PreparedStatement[]) => {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        results.push(await stmt.all<T>());
      }
      sqlite.exec('COMMIT');
      return results;
    } catch (error: unknown) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  };

  const d1: D1Database = {
    prepare(query: string) {
      return createPreparedStatement(query);
    },
    batch: runBatch,
    exec(query: string) {
      sqlite.exec(query);
      return Promise.resolve({ count: 1, duration: 0 });
    },
    withSession() {
      return {
        prepare: (query: string) => createPreparedStatement(query),
        batch: runBatch,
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

  async function signToken(
    email: string,
    options: { sub?: string; expirationTime?: string } = {},
  ): Promise<string> {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://inovacode-dev.cloudflareaccess.com')
      .setAudience('admin-aud-test')
      .setSubject(options.sub ?? 'cf-sub-1')
      .setExpirationTime(options.expirationTime ?? '10m')
      .sign(privateKey);
  }

  return { testApp, signToken };
}

void describe('inovaadmin admin worker routes', async () => {
  await it('returns public health payload on GET /api/v1/health', async () => {
    const { d1 } = createSqliteD1();
    const response = await app.fetch(
      new Request('https://admin.inovacode.dev/api/v1/health'),
      createMockEnv(d1),
    );
    assert.equal(response.status, 200);
    const body = await response.json<{ ok: boolean; app: string }>();
    assert.deepEqual(body, { ok: true, app: 'inovaadmin' });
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
    const meBody = await meRes.json<{
      user: {
        email: string;
        passkeyCount: number;
        activeSessionCount: number;
      } & Record<string, unknown>;
      enabledFeatures: string[];
    }>();
    assert.equal(meBody.user.email, 'admin@inovacode.dev');
    assert.equal(meBody.user.passkeyCount, 0);
    assert.equal(meBody.user.activeSessionCount, 1);
    assert.equal('passwordHash' in meBody.user, false);
    assert.equal(meBody.enabledFeatures.includes('mail'), true);
    assert.equal(meBody.enabledFeatures.includes('dash'), true);
    assert.equal(meBody.enabledFeatures.includes('docs'), true);
    assert.equal(meBody.enabledFeatures.includes('kanban'), true);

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

    const listAccountsRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/accounts', { headers: authHeaders }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(listAccountsRes.status, 200);
    const listedAccounts = await listAccountsRes.json<{
      accounts: Array<{ id: string; email: string }>;
    }>();
    assert.equal(listedAccounts.accounts.length, 2);

    const accountDetailRes = await testApp.fetch(
      new Request(`https://admin.inovacode.dev/api/v1/accounts/${createdAccount.account.id}`, {
        headers: authHeaders,
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(accountDetailRes.status, 200);
    const accountDetailBody = await accountDetailRes.json<{
      account: { id: string; email: string };
      passkeys: unknown[];
      activeSessions: unknown[];
      features: Array<{ key: string }>;
    }>();
    assert.equal(accountDetailBody.account.email, 'ana@inovacode.dev');
    assert.ok(accountDetailBody.features.length >= 5);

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
          members: [{ userId: 'admin-1', permission: 'owner' }],
        }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(createMailboxRes.status, 201);
    const createdMailbox = await createMailboxRes.json<{
      mailbox: {
        id: string;
        address: string;
        type: string;
        members: Array<{ userId: string; permission: string }>;
      };
    }>();
    assert.equal(createdMailbox.mailbox.type, 'shared');
    assert.equal(createdMailbox.mailbox.members.length, 1);
    assert.equal(createdMailbox.mailbox.members[0]?.userId, 'admin-1');

    const listMailboxesRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/shared-mailboxes', { headers: authHeaders }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(listMailboxesRes.status, 200);
    const listedMailboxes = await listMailboxesRes.json<{
      mailboxes: Array<{ id: string; members: Array<{ userId: string }> }>;
    }>();
    assert.equal(listedMailboxes.mailboxes.length, 1);
    assert.equal(listedMailboxes.mailboxes[0]?.members.length, 1);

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

    const listMembersRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/shared-mailboxes/${createdMailbox.mailbox.id}/members`,
        { headers: authHeaders },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(listMembersRes.status, 200);
    const listedMembers = await listMembersRes.json<{
      members: Array<{ userId: string; permission: string }>;
    }>();
    assert.equal(listedMembers.members.length, 2);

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

    const listFeaturesRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/features', { headers: authHeaders }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(listFeaturesRes.status, 200);
    const listedFeatures = await listFeaturesRes.json<{
      features: Array<{ key: string }>;
      overrides: unknown[];
    }>();
    assert.ok(listedFeatures.features.some((item) => item.key === 'drive'));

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

    const accountFeaturesRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/accounts/${createdAccount.account.id}/features`,
        { headers: authHeaders },
      ),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(accountFeaturesRes.status, 200);
    const accountFeaturesBody = await accountFeaturesRes.json<{
      userId: string;
      features: Array<{ key: string; enabled: boolean }>;
    }>();
    assert.equal(accountFeaturesBody.userId, createdAccount.account.id);
    assert.equal(accountFeaturesBody.features.find((item) => item.key === 'drive')?.enabled, true);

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

  await it('handles AccessAuthError for expired or wrong-domain JWTs and records failure audit logs', async () => {
    const { d1, sqlite } = createSqliteD1();
    const { testApp, signToken } = await createJwtTestHarness();

    const expiredToken = await signToken('admin@inovacode.dev', { expirationTime: '-1m' });
    const expiredRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': expiredToken },
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(expiredRes.status, 401);

    const wrongDomainToken = await signToken('outsider@gmail.com');
    const wrongDomainRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': wrongDomainToken },
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(wrongDomainRes.status, 403);

    const failureLogs = sqlite
      .prepare('SELECT action, status, metadata_json FROM audit_logs ORDER BY created_at ASC')
      .all() as Array<{ action: string; status: string; metadata_json: string }>;
    assert.equal(failureLogs.length, 2);
    assert.equal(failureLogs[0]?.action, 'admin.auth.denied');
    assert.equal(failureLogs[0]?.status, 'failure');
    assert.match(failureLogs[0]?.metadata_json ?? '', /invalid_token/);
    assert.equal(failureLogs[1]?.action, 'admin.auth.denied');
    assert.equal(failureLogs[1]?.status, 'failure');
    assert.match(failureLogs[1]?.metadata_json ?? '', /domain_not_allowed/);
  });

  await it('paginates audit logs deterministically across identical timestamps and rolls back failed batches', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'admin-1',
      email: 'admin@inovacode.dev',
      name: 'Admin Principal',
      role: 'admin',
      status: 'active',
    });

    const sameTs = Date.parse('2026-11-17T21:00:00.000Z');
    for (const id of ['audit-a', 'audit-b', 'audit-c', 'audit-d', 'audit-e']) {
      sqlite
        .prepare(
          'INSERT INTO audit_logs (id, actor_user_id, actor_email, action, status, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(id, 'admin-1', 'admin@inovacode.dev', 'account.update', 'success', '{}', sameTs);
    }

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('admin@inovacode.dev');
    const collectedIds: string[] = [];
    let cursor: string | null = null;

    do {
      const url = cursor
        ? `https://admin.inovacode.dev/api/v1/audit-logs?limit=2&before=${encodeURIComponent(cursor)}`
        : 'https://admin.inovacode.dev/api/v1/audit-logs?limit=2';
      const res = await testApp.fetch(
        new Request(url, { headers: { 'cf-access-jwt-assertion': token } }),
        createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
      );
      assert.equal(res.status, 200);
      const body = await res.json<{
        logs: Array<{ id: string }>;
        nextBefore: string | null;
      }>();
      for (const entry of body.logs) {
        collectedIds.push(entry.id);
      }
      cursor = body.nextBefore;
    } while (cursor);

    assert.deepEqual(collectedIds, ['audit-e', 'audit-d', 'audit-c', 'audit-b', 'audit-a']);

    await assert.rejects(
      d1.batch([
        d1
          .prepare(
            'INSERT INTO mailboxes (id, address, display_name, type, created_at) VALUES (?, ?, ?, ?, ?)',
          )
          .bind('mb-rollback', 'rollback@inovacode.dev', 'Rollback', 'shared', sameTs),
        d1
          .prepare(
            'INSERT INTO mailbox_members (id, mailbox_id, user_id, permission) VALUES (?, ?, ?, ?)',
          )
          .bind('mm-rollback', 'mb-rollback', 'non-existent-user', 'owner'),
      ]),
    );
    const rolledBack = sqlite.prepare('SELECT id FROM mailboxes WHERE id = ?').get('mb-rollback');
    assert.equal(rolledBack, undefined);
  });

  await it('rejects regenerate-token for disabled user, revokes tokens/sessions on disable, and enforces atomic last-admin SQL guard', async () => {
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
    seedUser({
      sqlite,
      id: 'member-pending',
      email: 'pending@inovacode.dev',
      name: 'Pending Member',
      role: 'member',
      status: 'pending',
    });

    const now = Date.now();
    sqlite
      .prepare(
        'INSERT INTO activation_tokens (id, user_id, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('tok-unused', 'member-pending', 'hash-unused', now + 3600_000, null, now);
    sqlite
      .prepare(
        'INSERT INTO activation_tokens (id, user_id, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('tok-used', 'member-pending', 'hash-used', now + 3600_000, now - 1000, now - 2000);
    sqlite
      .prepare(
        'INSERT INTO sso_sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('sess-member', 'member-pending', 'sess-hash-member', now + 3600_000, now);
    sqlite
      .prepare(
        'INSERT INTO sso_sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('sess-admin-1', 'admin-1', 'sess-hash-admin-1', now + 3600_000, now);

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('admin@inovacode.dev');
    const authHeaders = {
      'cf-access-jwt-assertion': token,
      'content-type': 'application/json',
      'x-forwarded-for': '   ',
    };

    const disableMemberRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/accounts/member-pending', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ status: 'disabled' }),
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(disableMemberRes.status, 200);

    const memberUnusedTokens = sqlite
      .prepare('SELECT id FROM activation_tokens WHERE user_id = ? AND used_at IS NULL')
      .all('member-pending');
    assert.equal(memberUnusedTokens.length, 0);

    const memberUsedTokens = sqlite
      .prepare('SELECT id FROM activation_tokens WHERE user_id = ? AND used_at IS NOT NULL')
      .all('member-pending');
    assert.equal(memberUsedTokens.length, 1);

    const memberSessions = sqlite
      .prepare('SELECT id FROM sso_sessions WHERE user_id = ?')
      .all('member-pending');
    assert.equal(memberSessions.length, 0);

    const regenDisabledRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/accounts/member-pending/regenerate-token', {
        method: 'POST',
        headers: authHeaders,
      }),
      createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(regenDisabledRes.status, 400);

    const latestAuditIp = sqlite
      .prepare('SELECT ip_address FROM audit_logs ORDER BY created_at DESC LIMIT 1')
      .get() as { ip_address: string | null };
    assert.equal(latestAuditIp.ip_address, null);

    let raceInjected = false;
    const raceD1: D1Database = {
      prepare: (query: string) => d1.prepare(query),
      exec: (query: string) => d1.exec(query),
      withSession: () => d1.withSession(),
      dump: () => d1.dump(),
      batch<T = unknown>(statements: D1PreparedStatement[]) {
        if (!raceInjected) {
          raceInjected = true;
          sqlite.prepare('UPDATE users SET status = ? WHERE id = ?').run('disabled', 'admin-2');
        }
        return d1.batch<T>(statements);
      },
    };

    const raceDisableRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/accounts/admin-1', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ status: 'disabled' }),
      }),
      createMockEnv(raceD1, { CF_ACCESS_AUD: 'admin-aud-test' }),
    );
    assert.equal(raceDisableRes.status, 400);
    const raceBody = await raceDisableRes.json<{ error: string }>();
    assert.equal(raceBody.error, 'Cannot demote or disable the last active administrator');

    const admin1Row = sqlite.prepare('SELECT status FROM users WHERE id = ?').get('admin-1') as {
      status: string;
    };
    assert.equal(admin1Row.status, 'active');

    const admin1Sessions = sqlite
      .prepare('SELECT id FROM sso_sessions WHERE user_id = ?')
      .all('admin-1');
    assert.equal(admin1Sessions.length, 1);
  });

  await it('manages global and user-mode AI connectors with one-click AI user provisioning and zero secret leaks', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'admin-1',
      email: 'admin@inovacode.dev',
      name: 'Admin Principal',
      role: 'admin',
      status: 'active',
    });

    const now = Date.now();
    sqlite
      .prepare(
        'INSERT INTO kanban_projects (id, key, name, description, icon, tone, board_type, issue_counter, lead_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'proj-core',
        'CORE',
        'Core Platform',
        'Projeto principal',
        'Kanban',
        'primary',
        'kanban',
        0,
        'admin-1',
        now,
        now,
      );

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('admin@inovacode.dev');
    const authHeaders = {
      'cf-access-jwt-assertion': token,
      'content-type': 'application/json',
    };
    const env = createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' });

    const createGlobalRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/ai-connectors', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Antigravity Global',
          provider: 'antigravity',
          mode: 'global',
          scopes: ['kanban:read', 'kanban:write', 'docs:read'],
        }),
      }),
      env,
    );
    assert.equal(createGlobalRes.status, 201);
    const createdGlobal = await createGlobalRes.json<{
      connector: {
        id: string;
        name: string;
        mode: string;
        tokenPrefix: string;
        status: string;
        scopes: string[];
      };
      rawToken: string;
    }>();
    assert.ok(createdGlobal.rawToken.startsWith('inova_ai_'));
    assert.equal(createdGlobal.connector.mode, 'global');
    assert.equal(createdGlobal.connector.status, 'active');

    const createAiUserRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/ai-connectors', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Claude Bot',
          provider: 'claude',
          mode: 'user',
          scopes: ['kanban:read', 'kanban:write'],
          projectIds: ['proj-core'],
          createAiUser: {
            name: 'Agente Claude',
            email: 'claude@inovacode.dev',
            projectRole: 'member',
          },
        }),
      }),
      env,
    );
    assert.equal(createAiUserRes.status, 201);
    const createdAiUser = await createAiUserRes.json<{
      connector: { id: string; userId: string; mode: string };
      rawToken: string;
      createdUser: { id: string; email: string; role: string; status: string } | null;
    }>();
    assert.ok(createdAiUser.createdUser);
    assert.equal(createdAiUser.createdUser?.email, 'claude@inovacode.dev');
    assert.equal(createdAiUser.createdUser?.status, 'active');
    assert.equal(createdAiUser.createdUser?.role, 'member');

    const memberRow = sqlite
      .prepare('SELECT role FROM kanban_project_members WHERE project_id = ? AND user_id = ?')
      .get('proj-core', createdAiUser.connector.userId) as { role: string } | undefined;
    assert.equal(memberRow?.role, 'member');

    const listRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/ai-connectors', {
        headers: authHeaders,
      }),
      env,
    );
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json<{
      connectors: Array<{ id: string }>;
      endpoints: { mcpUrl: string; kanbanApiUrl: string };
    }>();
    assert.equal(listBody.connectors.length, 2);
    assert.equal(listBody.endpoints.mcpUrl, 'https://kanban.inovacode.dev/api/v1/mcp');

    const rotateRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/ai-connectors/${createdGlobal.connector.id}/rotate`,
        {
          method: 'POST',
          headers: authHeaders,
        },
      ),
      env,
    );
    assert.equal(rotateRes.status, 200);
    const rotated = await rotateRes.json<{ rawToken: string }>();
    assert.ok(rotated.rawToken.startsWith('inova_ai_'));
    assert.notEqual(rotated.rawToken, createdGlobal.rawToken);

    const revokeRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/ai-connectors/${createdGlobal.connector.id}`,
        {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ status: 'revoked' }),
        },
      ),
      env,
    );
    assert.equal(revokeRes.status, 200);
    const revokedBody = await revokeRes.json<{ connector: { status: string } }>();
    assert.equal(revokedBody.connector.status, 'revoked');

    const deleteRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/ai-connectors/${createdGlobal.connector.id}`,
        {
          method: 'DELETE',
          headers: authHeaders,
        },
      ),
      env,
    );
    assert.equal(deleteRes.status, 200);

    const auditRows = sqlite
      .prepare('SELECT action, metadata_json FROM audit_logs')
      .all() as Array<{ action: string; metadata_json: string }>;
    const actions = auditRows.map((row) => row.action);
    assert.ok(actions.includes('ai.connector.create'));
    assert.ok(actions.includes('ai.connector.rotate'));
    assert.ok(actions.includes('ai.connector.update'));
    assert.ok(actions.includes('ai.connector.delete'));

    const serializedAudits = JSON.stringify(auditRows);
    assert.equal(serializedAudits.includes(createdGlobal.rawToken), false);
    assert.equal(serializedAudits.includes(rotated.rawToken), false);
    assert.equal(serializedAudits.includes(createdAiUser.rawToken), false);
  });

  await it('manages GitHub connections and project repository links without exposing raw tokens or webhook secrets', async () => {
    const { d1, sqlite } = createSqliteD1();
    seedUser({
      sqlite,
      id: 'admin-1',
      email: 'admin@inovacode.dev',
      name: 'Admin Principal',
      role: 'admin',
      status: 'active',
    });

    const now = Date.now();
    sqlite
      .prepare(
        'INSERT INTO kanban_projects (id, key, name, description, icon, tone, board_type, issue_counter, lead_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'proj-core',
        'CORE',
        'Core Platform',
        'Projeto principal',
        'Kanban',
        'primary',
        'kanban',
        0,
        'admin-1',
        now,
        now,
      );

    const { testApp, signToken } = await createJwtTestHarness();
    const token = await signToken('admin@inovacode.dev');
    const authHeaders = {
      'cf-access-jwt-assertion': token,
      'content-type': 'application/json',
    };
    const env = createMockEnv(d1, { CF_ACCESS_AUD: 'admin-aud-test' });

    const rawPat = 'ghp_SecretTokenValue99887766';
    const rawWebhookSecret = 'whsec_SuperSecret123';

    const createConnRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/github-connections', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Inovacode Org',
          ownerLogin: 'inovacode',
          accessToken: rawPat,
          webhookSecret: rawWebhookSecret,
        }),
      }),
      env,
    );
    assert.equal(createConnRes.status, 201);
    const createdConnText = await createConnRes.text();
    assert.equal(createdConnText.includes(rawPat), false);
    assert.equal(createdConnText.includes(rawWebhookSecret), false);
    const createdConn = JSON.parse(createdConnText) as {
      connection: {
        id: string;
        tokenMask: string;
        hasWebhookSecret: boolean;
        status: string;
      };
    };
    assert.ok(createdConn.connection.tokenMask.length > 0);
    assert.equal(createdConn.connection.hasWebhookSecret, true);
    assert.equal(createdConn.connection.status, 'active');

    const linkRepoRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/github-project-repos', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          projectId: 'proj-core',
          connectionId: createdConn.connection.id,
          repoFullName: 'https://github.com/inovacode/inova-workspace',
          defaultBranch: 'main',
          autoLinkByKey: true,
          autoMoveStatus: true,
        }),
      }),
      env,
    );
    assert.equal(linkRepoRes.status, 201);
    const linkedRepo = await linkRepoRes.json<{
      repo: { id: string; repoFullName: string; projectKey: string };
    }>();
    assert.equal(linkedRepo.repo.repoFullName, 'inovacode/inova-workspace');
    assert.equal(linkedRepo.repo.projectKey, 'CORE');

    const listRes = await testApp.fetch(
      new Request('https://admin.inovacode.dev/api/v1/github-connections', {
        headers: authHeaders,
      }),
      env,
    );
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    assert.equal(listText.includes(rawPat), false);
    assert.equal(listText.includes(rawWebhookSecret), false);
    const listBody = JSON.parse(listText) as {
      connections: Array<{ id: string }>;
      projectRepos: Array<{ id: string; projectKey: string }>;
    };
    assert.equal(listBody.connections.length, 1);
    assert.equal(listBody.projectRepos.length, 1);
    assert.equal(listBody.projectRepos[0]?.projectKey, 'CORE');

    const patchConnRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/github-connections/${createdConn.connection.id}`,
        {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ status: 'disabled' }),
        },
      ),
      env,
    );
    assert.equal(patchConnRes.status, 200);
    const patchedConn = await patchConnRes.json<{ connection: { status: string } }>();
    assert.equal(patchedConn.connection.status, 'disabled');

    const unlinkRepoRes = await testApp.fetch(
      new Request(`https://admin.inovacode.dev/api/v1/github-project-repos/${linkedRepo.repo.id}`, {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env,
    );
    assert.equal(unlinkRepoRes.status, 200);

    const deleteConnRes = await testApp.fetch(
      new Request(
        `https://admin.inovacode.dev/api/v1/github-connections/${createdConn.connection.id}`,
        {
          method: 'DELETE',
          headers: authHeaders,
        },
      ),
      env,
    );
    assert.equal(deleteConnRes.status, 200);

    const auditRows = sqlite
      .prepare('SELECT action, metadata_json FROM audit_logs')
      .all() as Array<{ action: string; metadata_json: string }>;
    const actions = auditRows.map((row) => row.action);
    assert.ok(actions.includes('github.connection.create'));
    assert.ok(actions.includes('github.connection.update'));
    assert.ok(actions.includes('github.connection.delete'));
    assert.ok(actions.includes('github.repo.link'));
    assert.ok(actions.includes('github.repo.unlink'));

    const serializedAudits = JSON.stringify(auditRows);
    assert.equal(serializedAudits.includes(rawPat), false);
    assert.equal(serializedAudits.includes(rawWebhookSecret), false);
  });
});
