import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SQLInputValue } from 'node:sqlite';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { app, createApp } from './worker.ts';

function createMockEnv(
  overrides: Partial<
    Env & { CF_ACCESS_AUD?: string; LOCAL_DEV_AUTH?: string; LOCAL_DEV_USER_EMAIL?: string }
  > = {},
) {
  return {
    APP_URL: 'https://mail.inovacode.dev',
    ALLOWED_EMAIL_DOMAIN: 'inovacode.dev',
    CF_TEAM_DOMAIN: 'https://novacode.cloudflareaccess.com',
    ...overrides,
  } as Env & { CF_ACCESS_AUD?: string; LOCAL_DEV_AUTH?: string; LOCAL_DEV_USER_EMAIL?: string };
}

function toSqlInput(value: unknown): SQLInputValue {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  if (
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'string' ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  throw new TypeError(`Unsupported SQL parameter type: ${typeof value}`);
}

function createMigratedSqliteD1(): { d1: D1Database; sqlite: DatabaseSync } {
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
    for (const statementSql of statements) {
      sqlite.exec(statementSql);
    }
  }

  const runners = new WeakMap<D1PreparedStatement, () => D1Result<Record<string, unknown>>>();

  const createStatement = (sql: string, boundParams: SQLInputValue[] = []): D1PreparedStatement => {
    const executeRun = (): D1Result<Record<string, unknown>> => {
      const stmt = sqlite.prepare(sql);
      const result = stmt.run(...boundParams);
      const changes = Number(result.changes);
      return {
        results: [],
        success: true,
        meta: {
          duration: 0,
          size_after: 0,
          rows_read: 0,
          rows_written: changes,
          last_row_id: Number(result.lastInsertRowid),
          changed_db: changes > 0,
          changes,
        },
      };
    };

    const executeAll = <T = Record<string, unknown>>(): D1Result<T> => {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...boundParams) as unknown as T[];
      return {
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
    };

    function raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
    function raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
    function raw<T = unknown[]>(options?: {
      columnNames?: boolean;
    }): Promise<[string[], ...T[]] | T[]> {
      const stmt = sqlite.prepare(sql);
      stmt.setReturnArrays(true);
      const rows = stmt.all(...boundParams) as unknown as T[];
      if (options?.columnNames) {
        const columnNames = stmt.columns().map((column) => column.name);
        return Promise.resolve([columnNames, ...rows]);
      }
      return Promise.resolve(rows);
    }

    function first<T = unknown>(colName: string): Promise<T | null>;
    function first<T = Record<string, unknown>>(): Promise<T | null>;
    function first<T = unknown>(colName?: string): Promise<T | null> {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...boundParams) as Record<string, unknown> | undefined;
      if (!row) {
        return Promise.resolve(null);
      }
      if (colName) {
        return Promise.resolve((row[colName] ?? null) as T | null);
      }
      return Promise.resolve(row as unknown as T);
    }

    const statement: D1PreparedStatement = {
      bind(...values: unknown[]) {
        return createStatement(
          sql,
          values.map((value) => toSqlInput(value)),
        );
      },
      first,
      run<T = Record<string, unknown>>() {
        return Promise.resolve(executeRun() as unknown as D1Result<T>);
      },
      all<T = Record<string, unknown>>() {
        return Promise.resolve(executeAll<T>());
      },
      raw,
    };

    runners.set(statement, executeRun);
    return statement;
  };

  const runBatch = <T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> => {
    sqlite.exec('BEGIN');
    try {
      const results: D1Result<T>[] = [];
      for (const statement of statements) {
        const runner = runners.get(statement);
        if (!runner) {
          throw new Error('Prepared statement did not originate from this D1 instance');
        }
        results.push(runner() as unknown as D1Result<T>);
      }
      sqlite.exec('COMMIT');
      return Promise.resolve(results);
    } catch (error: unknown) {
      sqlite.exec('ROLLBACK');
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };

  const d1: D1Database = {
    prepare(query: string) {
      return createStatement(query);
    },
    batch: runBatch,
    exec(query: string) {
      sqlite.exec(query);
      return Promise.resolve({ count: 0, duration: 0 });
    },
    withSession() {
      return {
        prepare: (query: string) => createStatement(query),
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

async function createAuthHarness(email = 'admin@inovacode.dev') {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'test-key';
  jwk.alg = 'RS256';
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const testApp = createApp({ jwks });
  const token = await new SignJWT({ email })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer('https://novacode.cloudflareaccess.com')
    .setAudience('aud-test')
    .setSubject('sub-1')
    .setExpirationTime('10m')
    .sign(privateKey);

  return { testApp, token };
}

function extractCookies(response: Response): string {
  const rawList = response.headers.getSetCookie();
  return rawList
    .map((entry) => entry.split(';')[0]?.trim() ?? '')
    .filter(Boolean)
    .join('; ');
}

async function createPkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

void describe('workspace worker routes', async () => {
  await it('returns health status on /api/v1/health with outbound disabled', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/health'),
      createMockEnv(),
    );
    assert.equal(response.status, 200);
    const body = await response.json<{
      ok: boolean;
      domain: string;
      outboundEnabled: boolean;
    }>();
    assert.deepEqual(body, {
      ok: true,
      domain: 'inovacode.dev',
      outboundEnabled: false,
    });
  });

  await it('returns 500 when CF_ACCESS_AUD is missing on protected routes', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me'),
      createMockEnv(),
    );
    assert.equal(response.status, 500);
  });

  await it('returns 401 when Cloudflare Access header is missing', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me'),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 401);
  });

  await it('blocks outbound email requests to external domains with 403', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const testApp = createApp({ jwks });

    const token = await new SignJWT({ email: 'dev@inovacode.dev' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://novacode.cloudflareaccess.com')
      .setAudience('aud-test')
      .setSubject('user-1')
      .setExpirationTime('10m')
      .sign(privateKey);

    const response = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/mail/send', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          to: ['externo@gmail.com'],
          subject: 'Teste externo',
          bodyText: 'Bloqueado nesta fase.',
        }),
      }),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 403);
    const body = await response.json<{ code: string; externalRecipients: string[] }>();
    assert.equal(body.code, 'outbound_disabled');
    assert.deepEqual(body.externalRecipients, ['externo@gmail.com']);
  });

  await it('validates payload on /api/v1/mail/send with 400 when malformed', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const testApp = createApp({ jwks });

    const token = await new SignJWT({ email: 'dev@inovacode.dev' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://novacode.cloudflareaccess.com')
      .setAudience('aud-test')
      .setSubject('user-1')
      .setExpirationTime('10m')
      .sign(privateKey);

    const response = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/mail/send', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ to: [] }),
      }),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 400);
  });

  await it('never enables LOCAL_DEV_AUTH on non-localhost hosts', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me'),
      createMockEnv({
        LOCAL_DEV_AUTH: 'true',
        LOCAL_DEV_USER_EMAIL: 'admin@inovacode.dev',
      }),
    );
    assert.equal(response.status, 500);
  });

  await it('returns 404 for removed dev seed route even when authenticated', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const testApp = createApp({ jwks });

    const token = await new SignJWT({ email: 'dev@inovacode.dev' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://novacode.cloudflareaccess.com')
      .setAudience('aud-test')
      .setSubject('user-1')
      .setExpirationTime('10m')
      .sign(privateKey);

    const response = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/dev/seed', {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': token },
      }),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test', LOCAL_DEV_AUTH: 'true' }),
    );
    assert.equal(response.status, 404);
  });

  await it('exposes OIDC discovery metadata without Access header', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/.well-known/openid-configuration'),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 200);
    const body = await response.json<{
      issuer: string;
      authorization_endpoint: string;
      token_endpoint: string;
      userinfo_endpoint: string;
      jwks_uri: string;
      code_challenge_methods_supported: string[];
    }>();
    assert.equal(body.issuer, 'https://mail.inovacode.dev');
    assert.equal(body.authorization_endpoint, 'https://mail.inovacode.dev/oauth/authorize');
    assert.equal(body.token_endpoint, 'https://mail.inovacode.dev/oauth/token');
    assert.equal(body.userinfo_endpoint, 'https://mail.inovacode.dev/oauth/userinfo');
    assert.equal(body.jwks_uri, 'https://mail.inovacode.dev/.well-known/jwks.json');
    assert.deepEqual(body.code_challenge_methods_supported, ['S256']);
  });

  await it('validates missing token on public activation inspect without Access header', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/activation/inspect'),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 400);
  });

  await it('requires authentication on /api/v1/security/password', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/security/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ newPassword: 'ValidPassword123!' }),
      }),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 401);
  });

  await it('includes enabledFeatures on /api/v1/me and respects user overrides', async () => {
    const { d1, sqlite } = createMigratedSqliteD1();
    const { testApp, token } = await createAuthHarness('admin@inovacode.dev');
    const env = createMockEnv({ CF_ACCESS_AUD: 'aud-test', DB: d1 });

    const initialRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': token },
      }),
      env,
    );
    assert.equal(initialRes.status, 200);
    const initialBody = await initialRes.json<{
      user: { id: string; email: string; role: string };
      enabledFeatures: string[];
    }>();
    assert.deepEqual(initialBody.enabledFeatures, ['calendar', 'dash', 'drive', 'mail', 'sso']);

    sqlite
      .prepare(
        'INSERT INTO user_app_access (id, user_id, feature_key, enabled, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('override-cal', initialBody.user.id, 'calendar', 0, Date.now());

    const updatedRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': token },
      }),
      env,
    );
    assert.equal(updatedRes.status, 200);
    const updatedBody = await updatedRes.json<{ enabledFeatures: string[] }>();
    assert.deepEqual(updatedBody.enabledFeatures, ['dash', 'drive', 'mail', 'sso']);
  });

  await it('records audit_logs for SSO auth events and admin actions without leaking secrets', async () => {
    const { d1, sqlite } = createMigratedSqliteD1();
    const { testApp, token: adminToken } = await createAuthHarness('admin@inovacode.dev');
    const env = createMockEnv({ CF_ACCESS_AUD: 'aud-test', DB: d1 });

    const bootstrapRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );
    assert.equal(bootstrapRes.status, 200);

    const invalidActivationRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/activation/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: 'invalid-activation-token-secret',
          password: 'SuperSecretPassword123!',
        }),
      }),
      env,
    );
    assert.equal(invalidActivationRes.status, 410);

    const createUserRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/admin/users', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Ana Silva',
          email: 'ana@inovacode.dev',
          recoveryEmail: 'ana.pessoal@gmail.com',
          role: 'member',
        }),
      }),
      env,
    );
    assert.equal(createUserRes.status, 201);
    const createdUserBody = await createUserRes.json<{
      user: { id: string; email: string };
      token: string;
    }>();

    const activateRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/activation/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: createdUserBody.token,
          password: 'AnaSecretPassword123!',
        }),
      }),
      env,
    );
    assert.equal(activateRes.status, 200);

    const badLoginRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/login/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'ana@inovacode.dev',
          password: 'WrongPasswordSecret999!',
        }),
      }),
      env,
    );
    assert.equal(badLoginRes.status, 401);

    const goodLoginRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/login/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'ana@inovacode.dev',
          password: 'AnaSecretPassword123!',
        }),
      }),
      env,
    );
    assert.equal(goodLoginRes.status, 200);
    const ssoCookie = extractCookies(goodLoginRes);

    const webauthnOptionsRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/webauthn/options', {
        method: 'POST',
      }),
      env,
    );
    assert.equal(webauthnOptionsRes.status, 200);
    const webauthnCookie = extractCookies(webauthnOptionsRes);

    const passkeyFailRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/webauthn/verify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: webauthnCookie,
        },
        body: JSON.stringify({
          credential: {
            id: 'missing-cred-id',
            rawId: 'missing-cred-id',
            type: 'public-key',
            response: {
              clientDataJSON: 'e30',
              authenticatorData: 'dGVzdA',
              signature: 'dGVzdA',
            },
          },
        }),
      }),
      env,
    );
    assert.equal(passkeyFailRes.status, 404);

    const { testApp: memberApp, token: memberToken } = await createAuthHarness('ana@inovacode.dev');
    const passwordUpdateRes = await memberApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/security/password', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': memberToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          password: 'UpdatedSecretPassword456!',
        }),
      }),
      env,
    );
    assert.equal(passwordUpdateRes.status, 200);

    const createClientRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/admin/oidc-clients', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'InovaApp',
          redirectUris: ['https://app.inovacode.dev/callback'],
        }),
      }),
      env,
    );
    assert.equal(createClientRes.status, 201);
    const clientBody = await createClientRes.json<{
      client: { id: string };
      clientSecret: string;
    }>();

    const codeVerifier = 'pkce-verifier-value-that-must-stay-secret-1234567890';
    const codeChallenge = await createPkceChallenge(codeVerifier);
    const authorizeUrl = new URL('https://mail.inovacode.dev/oauth/authorize');
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', clientBody.client.id);
    authorizeUrl.searchParams.set('redirect_uri', 'https://app.inovacode.dev/callback');
    authorizeUrl.searchParams.set('code_challenge', codeChallenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    authorizeUrl.searchParams.set('state', 'state-1');

    const authorizeRes = await testApp.fetch(
      new Request(authorizeUrl.toString(), {
        headers: { cookie: ssoCookie },
      }),
      env,
    );
    assert.equal(authorizeRes.status, 302);
    const redirectTarget = new URL(authorizeRes.headers.get('location') ?? '');
    const authCode = redirectTarget.searchParams.get('code') ?? '';
    assert.ok(authCode.length > 0);

    const tokenRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: authCode,
          client_id: clientBody.client.id,
          client_secret: clientBody.clientSecret,
          redirect_uri: 'https://app.inovacode.dev/callback',
          code_verifier: codeVerifier,
        }).toString(),
      }),
      env,
    );
    assert.equal(tokenRes.status, 200);
    const issuedTokens = await tokenRes.json<{ access_token: string; id_token: string }>();

    const patchUserRes = await testApp.fetch(
      new Request(`https://mail.inovacode.dev/api/v1/admin/users/${createdUserBody.user.id}`, {
        method: 'PATCH',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: 'disabled' }),
      }),
      env,
    );
    assert.equal(patchUserRes.status, 200);

    const deleteClientRes = await testApp.fetch(
      new Request(`https://mail.inovacode.dev/api/v1/admin/oidc-clients/${clientBody.client.id}`, {
        method: 'DELETE',
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );
    assert.equal(deleteClientRes.status, 200);

    const logs = sqlite
      .prepare('SELECT action, status, actor_email, target_id, metadata_json FROM audit_logs')
      .all() as Array<{
      action: string;
      status: string;
      actor_email: string | null;
      target_id: string | null;
      metadata_json: string;
    }>;

    const hasLog = (action: string, status: string) =>
      logs.some((row) => row.action === action && row.status === status);

    assert.equal(hasLog('sso.activation.failed', 'failure'), true);
    assert.equal(hasLog('sso.activation.complete', 'success'), true);
    assert.equal(hasLog('sso.login.password', 'failure'), true);
    assert.equal(hasLog('sso.login.password', 'success'), true);
    assert.equal(hasLog('sso.login.passkey', 'failure'), true);
    assert.equal(hasLog('security.password.updated', 'success'), true);
    assert.equal(hasLog('oidc.token.issued', 'success'), true);
    assert.equal(hasLog('admin.user.created', 'success'), true);
    assert.equal(hasLog('admin.user.updated', 'success'), true);
    assert.equal(hasLog('admin.oidc_client.created', 'success'), true);
    assert.equal(hasLog('admin.oidc_client.deleted', 'success'), true);

    const allSerialized = JSON.stringify(logs);
    const forbiddenSecrets = [
      'invalid-activation-token-secret',
      'SuperSecretPassword123!',
      createdUserBody.token,
      'AnaSecretPassword123!',
      'WrongPasswordSecret999!',
      'UpdatedSecretPassword456!',
      clientBody.clientSecret,
      codeVerifier,
      authCode,
      issuedTokens.access_token,
      issuedTokens.id_token,
    ];
    for (const secret of forbiddenSecrets) {
      assert.equal(allSerialized.includes(secret), false, `Audit logs leaked secret: ${secret}`);
    }
  });
});
