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

async function createAuthHarness(
  email = 'admin@inovacode.dev',
  options?: { calendarFetcher?: typeof fetch },
) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'test-key';
  jwk.alg = 'RS256';
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const testApp = createApp({ jwks, calendarFetcher: options?.calendarFetcher });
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
    assert.deepEqual(initialBody.enabledFeatures, [
      'calendar',
      'dash',
      'docs',
      'drive',
      'kanban',
      'mail',
      'sso',
    ]);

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
    assert.deepEqual(updatedBody.enabledFeatures, [
      'dash',
      'docs',
      'drive',
      'kanban',
      'mail',
      'sso',
    ]);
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

    const activationCompleteLog = logs.find((row) => row.action === 'sso.activation.complete');
    assert.ok(activationCompleteLog);
    assert.equal(activationCompleteLog.metadata_json.includes('activationRecordId'), true);
    assert.equal(activationCompleteLog.metadata_json.includes('[REDACTED]'), false);

    const passwordUpdateLog = logs.find((row) => row.action === 'security.password.updated');
    assert.ok(passwordUpdateLog);
    assert.equal(passwordUpdateLog.metadata_json.includes('previousAuthConfigured'), true);
    assert.equal(passwordUpdateLog.metadata_json.includes('[REDACTED]'), false);
  });

  await it('enforces disabled account blocking across workspace APIs, activation, and security routes', async () => {
    const { d1, sqlite } = createMigratedSqliteD1();
    const { testApp, token: adminToken } = await createAuthHarness('admin@inovacode.dev');
    const env = createMockEnv({ CF_ACCESS_AUD: 'aud-test', DB: d1 });

    const adminMeRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );
    assert.equal(adminMeRes.status, 200);

    const createRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/admin/users', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Blocked User',
          email: 'blocked@inovacode.dev',
          recoveryEmail: 'blocked.recovery@gmail.com',
          role: 'admin',
        }),
      }),
      env,
    );
    assert.equal(createRes.status, 201);
    const createdBody = await createRes.json<{
      user: { id: string };
      token: string;
    }>();

    sqlite.prepare('UPDATE users SET status = ? WHERE id = ?').run('disabled', createdBody.user.id);

    const { testApp: blockedApp, token: blockedToken } =
      await createAuthHarness('blocked@inovacode.dev');

    for (const path of ['/api/v1/me', '/api/v1/admin/users', '/api/v1/mail/threads']) {
      const blockedRes = await blockedApp.fetch(
        new Request(`https://mail.inovacode.dev${path}`, {
          headers: { 'cf-access-jwt-assertion': blockedToken },
        }),
        env,
      );
      assert.equal(blockedRes.status, 403);
      const blockedJson = await blockedRes.json<{ code: string }>();
      assert.equal(blockedJson.code, 'account_disabled');
    }

    const blockedPasswordRes = await blockedApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/security/password', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': blockedToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ password: 'DisabledUserPassword123!' }),
      }),
      env,
    );
    assert.equal(blockedPasswordRes.status, 403);

    const inspectDisabledRes = await testApp.fetch(
      new Request(
        `https://mail.inovacode.dev/api/v1/public/activation/inspect?token=${encodeURIComponent(createdBody.token)}`,
      ),
      env,
    );
    assert.equal(inspectDisabledRes.status, 403);

    const completeDisabledRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/activation/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: createdBody.token,
          password: 'DisabledUserPassword123!',
        }),
      }),
      env,
    );
    assert.equal(completeDisabledRes.status, 403);

    const userRow = sqlite
      .prepare('SELECT status, password_hash FROM users WHERE id = ?')
      .get(createdBody.user.id) as { status: string; password_hash: string | null };
    assert.equal(userRow.status, 'disabled');
    assert.equal(userRow.password_hash, null);

    const tokenRow = sqlite
      .prepare('SELECT used_at FROM activation_tokens WHERE user_id = ?')
      .get(createdBody.user.id) as { used_at: number | null };
    assert.equal(tokenRow.used_at, null);

    const activationFailedLogs = sqlite
      .prepare(
        "SELECT action, status, metadata_json FROM audit_logs WHERE action = 'account.activation.failed'",
      )
      .all() as Array<{ action: string; status: string; metadata_json: string }>;
    assert.equal(activationFailedLogs.length, 2);
    assert.match(activationFailedLogs[0]?.metadata_json ?? '', /account_disabled/);
  });

  await it('enforces last-admin guard, active admin status, and atomic user batch in workspace routes-admin', async () => {
    const { d1, sqlite } = createMigratedSqliteD1();
    const { testApp, token: adminToken } = await createAuthHarness('admin@inovacode.dev');
    const env = createMockEnv({ CF_ACCESS_AUD: 'aud-test', DB: d1 });

    const adminMeRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );
    assert.equal(adminMeRes.status, 200);
    const adminMe = await adminMeRes.json<{ user: { id: string } }>();

    const demoteLastRes = await testApp.fetch(
      new Request(`https://mail.inovacode.dev/api/v1/admin/users/${adminMe.user.id}`, {
        method: 'PATCH',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ role: 'member' }),
      }),
      env,
    );
    assert.equal(demoteLastRes.status, 400);

    const disableLastRes = await testApp.fetch(
      new Request(`https://mail.inovacode.dev/api/v1/admin/users/${adminMe.user.id}`, {
        method: 'PATCH',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: 'disabled' }),
      }),
      env,
    );
    assert.equal(disableLastRes.status, 400);

    const createSecondAdminRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/admin/users', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Pending Admin',
          email: 'pending-admin@inovacode.dev',
          recoveryEmail: 'pending.admin@gmail.com',
          role: 'admin',
        }),
      }),
      env,
    );
    assert.equal(createSecondAdminRes.status, 201);
    const secondAdmin = await createSecondAdminRes.json<{ user: { id: string } }>();

    const { testApp: pendingApp, token: pendingToken } = await createAuthHarness(
      'pending-admin@inovacode.dev',
    );
    const pendingAdminAccess = await pendingApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/admin/users', {
        headers: { 'cf-access-jwt-assertion': pendingToken },
      }),
      env,
    );
    assert.equal(pendingAdminAccess.status, 403);

    const promotePasswordRes = await pendingApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/security/password', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': pendingToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ password: 'PendingAdminPassword123!' }),
      }),
      env,
    );
    assert.equal(promotePasswordRes.status, 200);
    const promotedRow = sqlite
      .prepare('SELECT status FROM users WHERE id = ?')
      .get(secondAdmin.user.id) as { status: string };
    assert.equal(promotedRow.status, 'active');

    const disableSecondRes = await testApp.fetch(
      new Request(`https://mail.inovacode.dev/api/v1/admin/users/${secondAdmin.user.id}`, {
        method: 'PATCH',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: 'disabled' }),
      }),
      env,
    );
    assert.equal(disableSecondRes.status, 200);

    const regenDisabledRes = await testApp.fetch(
      new Request(
        `https://mail.inovacode.dev/api/v1/admin/users/${secondAdmin.user.id}/regenerate-token`,
        {
          method: 'POST',
          headers: { 'cf-access-jwt-assertion': adminToken },
        },
      ),
      env,
    );
    assert.equal(regenDisabledRes.status, 400);

    const remainingTokens = sqlite
      .prepare(
        'SELECT count(*) AS count FROM activation_tokens WHERE user_id = ? AND used_at IS NULL',
      )
      .get(secondAdmin.user.id) as { count: number };
    assert.equal(remainingTokens.count, 0);

    sqlite.exec(
      "CREATE TRIGGER fail_activation_insert BEFORE INSERT ON activation_tokens BEGIN SELECT RAISE(ABORT, 'simulated batch failure'); END;",
    );
    const failedCreateRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/admin/users', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Rollback User',
          email: 'rollback@inovacode.dev',
          recoveryEmail: 'rollback@gmail.com',
          role: 'member',
        }),
      }),
      env,
    );
    assert.equal(failedCreateRes.status, 500);
    const partialUser = sqlite
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('rollback@inovacode.dev');
    assert.equal(partialUser, undefined);
  });

  await it('records oidc.token.failed audit logs on /oauth/token errors without leaking secrets', async () => {
    const { d1, sqlite } = createMigratedSqliteD1();
    const { testApp, token: adminToken } = await createAuthHarness('admin@inovacode.dev');
    const env = createMockEnv({ CF_ACCESS_AUD: 'aud-test', DB: d1 });

    await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );

    const createClientRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/admin/oidc-clients', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'AuditTestClient',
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

    const invalidReqRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: clientBody.client.id,
        }).toString(),
      }),
      env,
    );
    assert.equal(invalidReqRes.status, 400);

    const badSecret = 'wrong-client-secret-should-never-log';
    const invalidClientRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: 'fake-code-never-log',
          client_id: clientBody.client.id,
          client_secret: badSecret,
        }).toString(),
      }),
      env,
    );
    assert.equal(invalidClientRes.status, 401);

    const badAuthCode = 'unknown-auth-code-never-log';
    const badVerifier = 'bad-code-verifier-never-log';
    const invalidGrantRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: badAuthCode,
          client_id: clientBody.client.id,
          client_secret: clientBody.clientSecret,
          code_verifier: badVerifier,
        }).toString(),
      }),
      env,
    );
    assert.equal(invalidGrantRes.status, 400);

    const setPassRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/security/password', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ password: 'AdminSsoPassword123!' }),
      }),
      env,
    );
    assert.equal(setPassRes.status, 200);

    const loginRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/login/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@inovacode.dev',
          password: 'AdminSsoPassword123!',
        }),
      }),
      env,
    );
    assert.equal(loginRes.status, 200);
    const ssoCookie = extractCookies(loginRes);

    const verifier = 'valid-pkce-verifier-never-logged-1234567890';
    const challenge = await createPkceChallenge(verifier);
    const authUrl = new URL('https://mail.inovacode.dev/oauth/authorize');
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', clientBody.client.id);
    authUrl.searchParams.set('redirect_uri', 'https://app.inovacode.dev/callback');
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    const authRes = await testApp.fetch(
      new Request(authUrl.toString(), { headers: { cookie: ssoCookie } }),
      env,
    );
    assert.equal(authRes.status, 302);
    const validCode = new URL(authRes.headers.get('location') ?? '').searchParams.get('code') ?? '';
    assert.ok(validCode.length > 0);

    const mismatchRedirectRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: validCode,
          client_id: clientBody.client.id,
          client_secret: clientBody.clientSecret,
          redirect_uri: 'https://evil.inovacode.dev/callback',
          code_verifier: verifier,
        }).toString(),
      }),
      env,
    );
    assert.equal(mismatchRedirectRes.status, 400);

    const badPkceRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: validCode,
          client_id: clientBody.client.id,
          client_secret: clientBody.clientSecret,
          redirect_uri: 'https://app.inovacode.dev/callback',
          code_verifier: badVerifier,
        }).toString(),
      }),
      env,
    );
    assert.equal(badPkceRes.status, 400);

    const successExchangeRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: validCode,
          client_id: clientBody.client.id,
          client_secret: clientBody.clientSecret,
          redirect_uri: 'https://app.inovacode.dev/callback',
          code_verifier: verifier,
        }).toString(),
      }),
      env,
    );
    assert.equal(successExchangeRes.status, 200);

    const replayCodeRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: validCode,
          client_id: clientBody.client.id,
          client_secret: clientBody.clientSecret,
          redirect_uri: 'https://app.inovacode.dev/callback',
          code_verifier: verifier,
        }).toString(),
      }),
      env,
    );
    assert.equal(replayCodeRes.status, 400);

    const failedTokenLogs = sqlite
      .prepare("SELECT status, metadata_json FROM audit_logs WHERE action = 'oidc.token.failed'")
      .all() as Array<{ status: string; metadata_json: string }>;
    assert.equal(failedTokenLogs.length, 6);
    assert.equal(
      failedTokenLogs.every((row) => row.status === 'failure'),
      true,
    );

    const serialized = JSON.stringify(failedTokenLogs);
    assert.match(serialized, /invalid_request/);
    assert.match(serialized, /invalid_client/);
    assert.match(serialized, /code_not_found/);
    assert.match(serialized, /redirect_uri_mismatch/);
    assert.match(serialized, /pkce_verification_failed/);
    assert.match(serialized, /code_already_used/);
    for (const secret of [
      clientBody.clientSecret,
      badSecret,
      badAuthCode,
      badVerifier,
      validCode,
      verifier,
      'fake-code-never-log',
    ]) {
      assert.equal(serialized.includes(secret), false);
    }
  });

  await it('imports, previews, syncs, expands RRULE, enforces SSRF/read-only, and never leaks secret URLs', async () => {
    const { d1, sqlite } = createMigratedSqliteD1();
    const secretUrl = 'webcal://p44-caldav.icloud.com/published/2/super-secret-apple-token-xyz123';

    let feedVersion = 1;
    let forceFailure = false;
    const mockFetcher: typeof fetch = (_input, init) => {
      if (forceFailure) {
        return Promise.resolve(new Response('Upstream unavailable', { status: 503 }));
      }
      const headers = new Headers(init?.headers);
      if (feedVersion === 1 && headers.get('if-none-match') === '"v1"') {
        return Promise.resolve(new Response(null, { status: 304, headers: { etag: '"v1"' } }));
      }

      if (feedVersion === 1) {
        const icsV1 = [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'PRODID:-//Apple Inc.//iCloud Calendar//EN',
          'X-WR-CALNAME:Pessoal Apple',
          'X-WR-TIMEZONE:America/Sao_Paulo',
          'BEGIN:VEVENT',
          'UID:apple-weekly-1',
          'DTSTART:20261207T120000Z',
          'DTEND:20261207T130000Z',
          'SUMMARY:Treino semanal',
          'RRULE:FREQ=WEEKLY;BYDAY=MO,WE',
          'END:VEVENT',
          'BEGIN:VEVENT',
          'UID:apple-oneoff-1',
          'DTSTART:20261215T150000Z',
          'DTEND:20261215T160000Z',
          'SUMMARY:Dentista',
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n');
        return Promise.resolve(new Response(icsV1, { status: 200, headers: { etag: '"v1"' } }));
      }

      const icsV2 = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Apple Inc.//iCloud Calendar//EN',
        'X-WR-CALNAME:Pessoal Apple',
        'BEGIN:VEVENT',
        'UID:apple-weekly-1',
        'DTSTART:20261207T120000Z',
        'DTEND:20261207T130000Z',
        'SUMMARY:Treino semanal atualizado',
        'RRULE:FREQ=WEEKLY;BYDAY=MO,WE',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      return Promise.resolve(new Response(icsV2, { status: 200, headers: { etag: '"v2"' } }));
    };

    const { testApp, token } = await createAuthHarness('tito@inovacode.dev', {
      calendarFetcher: mockFetcher,
    });
    const env = createMockEnv({ CF_ACCESS_AUD: 'aud-test', DB: d1 });

    const ssrfRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/import/preview', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ mode: 'url', url: 'https://127.0.0.1/private.ics' }),
      }),
      env,
    );
    assert.equal(ssrfRes.status, 400);

    const previewRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/import/preview', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ mode: 'url', url: secretUrl }),
      }),
      env,
    );
    assert.equal(previewRes.status, 200);
    const previewBody = await previewRes.json<{
      suggestedName: string;
      detectedProvider: string;
      eventCount: number;
      recurringCount: number;
      sourceUrlMasked: string;
    }>();
    assert.equal(previewBody.suggestedName, 'Pessoal Apple');
    assert.equal(previewBody.detectedProvider, 'apple');
    assert.equal(previewBody.eventCount, 2);
    assert.equal(previewBody.recurringCount, 1);
    assert.equal(previewBody.sourceUrlMasked, 'https://p44-caldav.icloud.com/•••');
    assert.equal(JSON.stringify(previewBody).includes('super-secret-apple-token-xyz123'), false);

    const importRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/import', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'url',
          url: secretUrl,
          name: 'Pessoal (Apple)',
          tone: 'primary',
        }),
      }),
      env,
    );
    assert.equal(importRes.status, 201);
    const importBody = await importRes.json<{
      calendar: {
        id: string;
        provider: string;
        sourceType: string;
        isReadOnly: boolean;
        sourceUrlMasked: string;
      };
      summary: { created: number; updated: number; removed: number };
    }>();
    assert.equal(importBody.calendar.provider, 'apple');
    assert.equal(importBody.calendar.sourceType, 'ics_url');
    assert.equal(importBody.calendar.isReadOnly, true);
    assert.equal(importBody.summary.created, 2);
    assert.equal(JSON.stringify(importBody).includes('super-secret-apple-token-xyz123'), false);

    const duplicateRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/import', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ mode: 'url', url: secretUrl }),
      }),
      env,
    );
    assert.equal(duplicateRes.status, 409);

    const blockedWriteRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/events', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          calendarId: importBody.calendar.id,
          title: 'Tentativa em somente leitura',
          startsAt: '2026-12-15T10:00:00.000Z',
          endsAt: '2026-12-15T11:00:00.000Z',
        }),
      }),
      env,
    );
    assert.equal(blockedWriteRes.status, 403);

    const eventsRes = await testApp.fetch(
      new Request(
        'https://mail.inovacode.dev/api/v1/calendar/events?start=2026-12-14T00:00:00.000Z&end=2026-12-20T23:59:59.000Z',
        { headers: { 'cf-access-jwt-assertion': token } },
      ),
      env,
    );
    assert.equal(eventsRes.status, 200);
    const eventsBody = await eventsRes.json<{
      events: Array<{ title: string; isRecurring: boolean; isReadOnly: boolean }>;
    }>();
    assert.equal(eventsBody.events.filter((ev) => ev.title === 'Treino semanal').length, 2);
    assert.equal(
      eventsBody.events.some((ev) => ev.title === 'Dentista' && ev.isReadOnly),
      true,
    );

    const sync304Res = await testApp.fetch(
      new Request(
        `https://mail.inovacode.dev/api/v1/calendar/calendars/${importBody.calendar.id}/sync`,
        { method: 'POST', headers: { 'cf-access-jwt-assertion': token } },
      ),
      env,
    );
    assert.equal(sync304Res.status, 200);
    const sync304Body = await sync304Res.json<{ notModified: boolean }>();
    assert.equal(sync304Body.notModified, true);

    feedVersion = 2;
    const syncV2Res = await testApp.fetch(
      new Request(
        `https://mail.inovacode.dev/api/v1/calendar/calendars/${importBody.calendar.id}/sync`,
        { method: 'POST', headers: { 'cf-access-jwt-assertion': token } },
      ),
      env,
    );
    assert.equal(syncV2Res.status, 200);
    const syncV2Body = await syncV2Res.json<{
      notModified: boolean;
      summary: { created: number; updated: number; removed: number };
    }>();
    assert.equal(syncV2Body.notModified, false);
    assert.equal(syncV2Body.summary.updated, 1);
    assert.equal(syncV2Body.summary.removed, 1);

    forceFailure = true;
    const syncFailRes = await testApp.fetch(
      new Request(
        `https://mail.inovacode.dev/api/v1/calendar/calendars/${importBody.calendar.id}/sync`,
        { method: 'POST', headers: { 'cf-access-jwt-assertion': token } },
      ),
      env,
    );
    assert.equal(syncFailRes.status, 502);

    const calsAfterFailRes = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/calendars', {
        headers: { 'cf-access-jwt-assertion': token },
      }),
      env,
    );
    const calsAfterFail = await calsAfterFailRes.json<{
      calendars: Array<{
        id: string;
        lastSyncStatus: string;
        eventCount: number;
        sourceUrlMasked: string | null;
      }>;
    }>();
    const syncedCal = calsAfterFail.calendars.find((item) => item.id === importBody.calendar.id);
    assert.ok(syncedCal);
    assert.equal(syncedCal.lastSyncStatus, 'error');
    assert.equal(syncedCal.eventCount, 1);
    assert.equal(JSON.stringify(calsAfterFail).includes('super-secret-apple-token-xyz123'), false);

    const auditRows = sqlite.prepare('SELECT action, metadata_json FROM audit_logs').all();
    assert.equal(JSON.stringify(auditRows).includes('super-secret-apple-token-xyz123'), false);
  });

  await it('imports .ics files idempotently across users and enforces last-local-calendar guard', async () => {
    const { d1 } = createMigratedSqliteD1();
    const { testApp: appA, token: tokenA } = await createAuthHarness('tito@inovacode.dev');
    const { testApp: appB, token: tokenB } = await createAuthHarness('ana@inovacode.dev');
    const env = createMockEnv({ CF_ACCESS_AUD: 'aud-test', DB: d1 });

    const samsungIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Samsung Electronics//Samsung Calendar//EN',
      'X-WR-CALNAME:Samsung Pessoal',
      'BEGIN:VEVENT',
      'UID:shared-samsung-uid-1',
      'DTSTART:20261218T140000Z',
      'DTEND:20261218T150000Z',
      'SUMMARY:Aniversário família',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const importARes = await appA.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/import', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': tokenA,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'ics',
          icsContent: samsungIcs,
          tone: 'success',
        }),
      }),
      env,
    );
    assert.equal(importARes.status, 201);
    const importABody = await importARes.json<{
      calendar: { id: string; provider: string; isReadOnly: boolean; name: string };
      summary: { created: number; updated: number };
    }>();
    assert.equal(importABody.calendar.provider, 'samsung');
    assert.equal(importABody.calendar.isReadOnly, false);
    assert.equal(importABody.calendar.name, 'Samsung Pessoal');
    assert.equal(importABody.summary.created, 1);

    const reimportARes = await appA.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/import', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': tokenA,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'ics',
          icsContent: samsungIcs,
          targetCalendarId: importABody.calendar.id,
        }),
      }),
      env,
    );
    assert.equal(reimportARes.status, 201);
    const reimportABody = await reimportARes.json<{
      summary: { created: number; updated: number };
    }>();
    assert.equal(reimportABody.summary.created, 0);
    assert.equal(reimportABody.summary.updated, 1);

    const importBRes = await appB.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/import', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': tokenB,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'ics',
          icsContent: samsungIcs,
          name: 'Pessoal Ana',
        }),
      }),
      env,
    );
    assert.equal(importBRes.status, 201);

    const calsARes = await appA.fetch(
      new Request('https://mail.inovacode.dev/api/v1/calendar/calendars', {
        headers: { 'cf-access-jwt-assertion': tokenA },
      }),
      env,
    );
    const calsA = await calsARes.json<{
      calendars: Array<{ id: string; sourceType: string }>;
    }>();
    const localCal = calsA.calendars.find((item) => item.sourceType === 'local');
    assert.ok(localCal);

    const deleteLastLocalRes = await appA.fetch(
      new Request(`https://mail.inovacode.dev/api/v1/calendar/calendars/${localCal.id}`, {
        method: 'DELETE',
        headers: { 'cf-access-jwt-assertion': tokenA },
      }),
      env,
    );
    assert.equal(deleteLastLocalRes.status, 400);

    const deleteImportedRes = await appA.fetch(
      new Request(
        `https://mail.inovacode.dev/api/v1/calendar/calendars/${importABody.calendar.id}`,
        {
          method: 'DELETE',
          headers: { 'cf-access-jwt-assertion': tokenA },
        },
      ),
      env,
    );
    assert.equal(deleteImportedRes.status, 200);
  });
});
