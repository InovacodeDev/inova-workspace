import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  AI_CONNECTOR_TOKEN_PREFIX,
  appFeatures,
  auditLogs,
  buildAuditLogRecord,
  buildGithubItemUrl,
  createDb,
  extractAiConnectorToken,
  extractIssueKeysFromText,
  generateAiConnectorSecret,
  hasConnectorScope,
  listEffectiveFeaturesForUser,
  maskGithubToken,
  mergeFeatureAccess,
  normalizeRepoFullName,
  parseConnectorScopes,
  recordAuditLog,
  userAppAccess,
} from './index.ts';

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

function createStubD1(resolveRawRows: (sql: string, params: unknown[]) => unknown[][]): {
  d1: D1Database;
  executed: CapturedQuery[];
} {
  const executed: CapturedQuery[] = [];

  const createStatement = (sql: string, boundParams: unknown[] = []): D1PreparedStatement => {
    function raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
    function raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
    function raw<T = unknown[]>(options?: {
      columnNames?: boolean;
    }): Promise<[string[], ...T[]] | T[]> {
      executed.push({ sql, params: boundParams });
      const rows = resolveRawRows(sql, boundParams);
      if (options?.columnNames) {
        return Promise.resolve([[] as string[], ...(rows as unknown as T[])]);
      }
      return Promise.resolve(rows as unknown as T[]);
    }

    const statement: D1PreparedStatement = {
      bind(...values: unknown[]) {
        return createStatement(sql, values);
      },
      first<T = unknown>() {
        const rows = resolveRawRows(sql, boundParams);
        return Promise.resolve((rows[0]?.[0] ?? null) as T | null);
      },
      run<T = Record<string, unknown>>() {
        executed.push({ sql, params: boundParams });
        const result: D1Result<T> = {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: 1,
            last_row_id: 0,
            changed_db: true,
            changes: 1,
          },
        };
        return Promise.resolve(result);
      },
      all<T = Record<string, unknown>>() {
        executed.push({ sql, params: boundParams });
        const result: D1Result<T> = {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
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
      return createStatement(query);
    },
    batch<T = unknown>() {
      return Promise.resolve([] as D1Result<T>[]);
    },
    exec() {
      return Promise.resolve({ count: 0, duration: 0 });
    },
    withSession() {
      return {
        prepare: (query: string) => createStatement(query),
        batch<T = unknown>() {
          return Promise.resolve([] as D1Result<T>[]);
        },
        getBookmark: () => null,
      };
    },
    dump() {
      return Promise.resolve(new ArrayBuffer(0));
    },
  };

  return { d1, executed };
}

void describe('audit log helpers', async () => {
  await it('builds audit log record and masks sensitive fields recursively', () => {
    const createdAt = new Date('2026-11-17T20:00:00.000Z');
    const record = buildAuditLogRecord({
      id: 'audit-1',
      actorUserId: 'user-1',
      actorEmail: '  Admin@InovaCode.DEV ',
      action: 'oidc.client.create',
      targetType: 'oidc_client',
      targetId: 'client-1',
      status: 'success',
      ipAddress: '127.0.0.1',
      userAgent: 'TestAgent/1.0',
      createdAt,
      metadata: {
        clientName: 'Claude Team',
        clientSecret: 'super-secret-value',
        passwordHash: '$pbkdf2$hash',
        accessToken: 'jwt-token',
        nested: {
          refreshToken: 'refresh-123',
          authorization: 'Bearer abc',
          safeField: 'visible',
        },
        items: [{ activationToken: 'act-999', label: 'primary' }],
      },
    });

    assert.equal(record.id, 'audit-1');
    assert.equal(record.actorUserId, 'user-1');
    assert.equal(record.actorEmail, 'admin@inovacode.dev');
    assert.equal(record.action, 'oidc.client.create');
    assert.equal(record.targetType, 'oidc_client');
    assert.equal(record.targetId, 'client-1');
    assert.equal(record.status, 'success');
    assert.equal(record.ipAddress, '127.0.0.1');
    assert.equal(record.userAgent, 'TestAgent/1.0');
    assert.equal(record.createdAt, createdAt);

    const parsedMetadata = JSON.parse(record.metadataJson) as {
      clientName: string;
      clientSecret: string;
      passwordHash: string;
      accessToken: string;
      nested: { refreshToken: string; authorization: string; safeField: string };
      items: Array<{ activationToken: string; label: string }>;
    };
    assert.equal(parsedMetadata.clientName, 'Claude Team');
    assert.equal(parsedMetadata.clientSecret, '[REDACTED]');
    assert.equal(parsedMetadata.passwordHash, '[REDACTED]');
    assert.equal(parsedMetadata.accessToken, '[REDACTED]');
    assert.equal(parsedMetadata.nested.refreshToken, '[REDACTED]');
    assert.equal(parsedMetadata.nested.authorization, '[REDACTED]');
    assert.equal(parsedMetadata.nested.safeField, 'visible');
    assert.equal(parsedMetadata.items[0]?.activationToken, '[REDACTED]');
    assert.equal(parsedMetadata.items[0]?.label, 'primary');
  });

  await it('provides default id, status, metadataJson, and createdAt when omitted', () => {
    const record = buildAuditLogRecord({
      action: 'admin.access.denied',
    });

    assert.ok(record.id.length > 0);
    assert.equal(record.actorUserId, null);
    assert.equal(record.actorEmail, null);
    assert.equal(record.targetType, null);
    assert.equal(record.targetId, null);
    assert.equal(record.status, 'success');
    assert.equal(record.metadataJson, '{}');
    assert.ok(record.createdAt instanceof Date);
  });

  await it('inserts masked audit log record through Drizzle', async () => {
    assert.ok(auditLogs);
    const { d1, executed } = createStubD1(() => []);
    const db = createDb(d1);

    await recordAuditLog(db, {
      id: 'audit-db-1',
      actorUserId: 'user-99',
      actorEmail: 'admin@inovacode.dev',
      action: 'account.token.regenerate',
      targetType: 'user',
      targetId: 'user-2',
      status: 'success',
      metadata: {
        activationToken: 'raw-secret-token',
        reason: 'onboarding',
      },
      createdAt: new Date('2026-11-17T20:10:00.000Z'),
    });

    assert.equal(executed.length, 1);
    assert.match(executed[0]?.sql ?? '', /insert into "audit_logs"/i);
    assert.ok(
      executed[0]?.params.includes('{"activationToken":"[REDACTED]","reason":"onboarding"}'),
    );
  });
});

void describe('feature flag helpers', async () => {
  await it('merges global feature catalog with user overrides', () => {
    const globalDate = new Date('2026-11-17T10:00:00.000Z');
    const overrideDate = new Date('2026-11-17T12:00:00.000Z');

    const merged = mergeFeatureAccess(
      [
        {
          key: 'mail',
          name: 'InovaMail',
          description: 'Correio eletrônico',
          enabledGlobally: true,
          updatedAt: globalDate,
        },
        {
          key: 'drive',
          name: 'InovaDrive',
          description: 'Arquivos',
          enabledGlobally: true,
          updatedAt: globalDate,
        },
        {
          key: 'dash',
          name: 'InovaAdmin',
          description: 'Painel admin',
          enabledGlobally: false,
          updatedAt: globalDate,
        },
      ],
      [
        {
          featureKey: 'drive',
          enabled: false,
          updatedAt: overrideDate,
        },
        {
          featureKey: 'dash',
          enabled: true,
          updatedAt: overrideDate,
        },
        {
          featureKey: 'unknown_feature',
          enabled: true,
          updatedAt: overrideDate,
        },
      ],
    );

    assert.equal(merged.length, 3);
    assert.deepEqual(merged[0], {
      key: 'mail',
      name: 'InovaMail',
      description: 'Correio eletrônico',
      enabledGlobally: true,
      userOverride: null,
      enabled: true,
      updatedAt: globalDate,
    });
    assert.deepEqual(merged[1], {
      key: 'drive',
      name: 'InovaDrive',
      description: 'Arquivos',
      enabledGlobally: true,
      userOverride: false,
      enabled: false,
      updatedAt: overrideDate,
    });
    assert.deepEqual(merged[2], {
      key: 'dash',
      name: 'InovaAdmin',
      description: 'Painel admin',
      enabledGlobally: false,
      userOverride: true,
      enabled: true,
      updatedAt: overrideDate,
    });
  });

  await it('queries app_features and user_app_access to resolve effective features', async () => {
    assert.ok(appFeatures);
    assert.ok(userAppAccess);

    const globalTs = Date.parse('2026-11-17T10:00:00.000Z');
    const overrideTs = Date.parse('2026-11-17T11:00:00.000Z');
    const { d1 } = createStubD1((sql) => {
      if (sql.includes('"app_features"')) {
        return [
          ['dash', 'InovaAdmin', 'Painel administrativo', 0, globalTs],
          ['mail', 'InovaMail', 'Correio corporativo', 1, globalTs],
        ];
      }
      if (sql.includes('"user_app_access"')) {
        return [['override-1', 'user-1', 'dash', 1, 'admin-1', overrideTs]];
      }
      return [];
    });

    const db = createDb(d1);
    const effective = await listEffectiveFeaturesForUser(db, 'user-1');

    assert.equal(effective.length, 2);
    assert.deepEqual(effective[0], {
      key: 'dash',
      name: 'InovaAdmin',
      description: 'Painel administrativo',
      enabledGlobally: false,
      userOverride: true,
      enabled: true,
      updatedAt: new Date(overrideTs),
    });
    assert.deepEqual(effective[1], {
      key: 'mail',
      name: 'InovaMail',
      description: 'Correio corporativo',
      enabledGlobally: true,
      userOverride: null,
      enabled: true,
      updatedAt: new Date(globalTs),
    });
  });

  await it('includes consolidated migrations 0000 through 0008 with idempotent app_features seeds', () => {
    const migrationsDir = join(import.meta.dirname, '..', 'drizzle', 'migrations');
    const sqlFiles = readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort();

    assert.equal(sqlFiles.length, 9);
    assert.ok(sqlFiles[0]?.startsWith('0000_'));
    assert.ok(sqlFiles[1]?.startsWith('0001_'));
    assert.ok(sqlFiles[2]?.startsWith('0002_'));
    assert.ok(sqlFiles[3]?.startsWith('0003_'));
    assert.ok(sqlFiles[4]?.startsWith('0004_'));
    assert.ok(sqlFiles[5]?.startsWith('0005_'));
    assert.ok(sqlFiles[6]?.startsWith('0006_'));
    assert.ok(sqlFiles[7]?.startsWith('0007_'));
    assert.ok(sqlFiles[8]?.startsWith('0008_'));

    const migration0003 = readFileSync(join(migrationsDir, sqlFiles[3] ?? ''), 'utf8');
    assert.match(migration0003, /CREATE TABLE `audit_logs`/);
    assert.match(migration0003, /CREATE TABLE `app_features`/);
    assert.match(migration0003, /CREATE TABLE `user_app_access`/);
    assert.match(migration0003, /INSERT OR IGNORE INTO `app_features`/);
    for (const key of ['mail', 'calendar', 'drive', 'sso', 'dash']) {
      assert.ok(migration0003.includes(`'${key}'`));
    }

    const migration0004 = readFileSync(join(migrationsDir, sqlFiles[4] ?? ''), 'utf8');
    assert.match(migration0004, /CREATE TABLE `doc_spaces`/);
    assert.match(migration0004, /CREATE TABLE `doc_pages`/);
    assert.match(migration0004, /CREATE TABLE `doc_page_revisions`/);
    assert.match(migration0004, /INSERT OR IGNORE INTO `app_features`/);
    assert.ok(migration0004.includes(`'docs'`));

    const migration0005 = readFileSync(join(migrationsDir, sqlFiles[5] ?? ''), 'utf8');
    assert.match(migration0005, /CREATE TABLE `kanban_projects`/);
    assert.match(migration0005, /CREATE TABLE `kanban_sprints`/);
    assert.match(migration0005, /CREATE TABLE `kanban_issues`/);
    assert.match(migration0005, /INSERT OR IGNORE INTO `app_features`/);
    assert.ok(migration0005.includes(`'kanban'`));

    const migration0006 = readFileSync(join(migrationsDir, sqlFiles[6] ?? ''), 'utf8');
    assert.match(migration0006, /CREATE TABLE `ai_connectors`/);
    assert.match(migration0006, /CREATE UNIQUE INDEX `ai_connectors_token_hash_unique`/);

    const migration0007 = readFileSync(join(migrationsDir, sqlFiles[7] ?? ''), 'utf8');
    assert.match(migration0007, /CREATE TABLE `github_connections`/);
    assert.match(migration0007, /CREATE TABLE `github_project_repos`/);
    assert.match(migration0007, /CREATE TABLE `github_issue_links`/);
    assert.match(migration0007, /InovaAtlas/);
    assert.match(migration0007, /InovaFlow/);

    const migration0008 = readFileSync(join(migrationsDir, sqlFiles[8] ?? ''), 'utf8');
    assert.match(migration0008, /ALTER TABLE `calendars` ADD `provider`/);
    assert.match(migration0008, /ALTER TABLE `calendars` ADD `source_type`/);
    assert.match(migration0008, /ALTER TABLE `calendars` ADD `source_url`/);
    assert.match(migration0008, /ALTER TABLE `events` ADD `external_uid`/);
    assert.match(migration0008, /CREATE INDEX `events_calendar_ext_uid_idx`/);
  });
});

void describe('ai connector helpers', async () => {
  await it('generates prefixed tokens and hashes without collisions', async () => {
    const first = await generateAiConnectorSecret();
    const second = await generateAiConnectorSecret();

    assert.ok(first.rawToken.startsWith(AI_CONNECTOR_TOKEN_PREFIX));
    assert.ok(first.tokenPrefix.startsWith(AI_CONNECTOR_TOKEN_PREFIX));
    assert.equal(first.tokenPrefix.length, AI_CONNECTOR_TOKEN_PREFIX.length + 8);
    assert.equal(first.tokenHash.length, 64);
    assert.notEqual(first.rawToken, second.rawToken);
    assert.notEqual(first.tokenHash, second.tokenHash);
  });

  await it('extracts connector tokens from authorization or x-inova-ai-key headers', () => {
    const bearerHeaders = new Headers({
      authorization: 'Bearer inova_ai_abcdef123456',
    });
    assert.equal(extractAiConnectorToken(bearerHeaders), 'inova_ai_abcdef123456');

    const apiKeyHeaders = new Headers({
      'x-inova-ai-key': 'inova_ai_fedcba654321',
    });
    assert.equal(extractAiConnectorToken(apiKeyHeaders), 'inova_ai_fedcba654321');

    const nonAiBearer = new Headers({
      authorization: 'Bearer regular_jwt_token',
    });
    assert.equal(extractAiConnectorToken(nonAiBearer), null);
  });

  await it('parses scopes safely and grants read access when write scope is enabled', () => {
    const parsed = parseConnectorScopes(
      '["kanban:write","invalid:scope","docs:read","kanban:write"]',
    );
    assert.deepEqual(parsed, ['kanban:write', 'docs:read']);

    assert.equal(hasConnectorScope(parsed, 'kanban:read'), true);
    assert.equal(hasConnectorScope(parsed, 'kanban:write'), true);
    assert.equal(hasConnectorScope(parsed, 'docs:read'), true);
    assert.equal(hasConnectorScope(parsed, 'docs:write'), false);
    assert.equal(hasConnectorScope(parsed, 'mail:read'), false);
  });
});

void describe('github integration helpers', async () => {
  await it('masks github tokens and normalizes repository names', () => {
    assert.equal(maskGithubToken('ghp_1234567890abcdef'), 'ghp_12...cdef');
    assert.equal(
      normalizeRepoFullName('https://github.com/inovacode/inova-api.git'),
      'inovacode/inova-api',
    );
    assert.equal(normalizeRepoFullName('inovacode/inova-web/extra'), null);
    assert.equal(
      buildGithubItemUrl('inovacode/inova-api', 'pull_request', 42),
      'https://github.com/inovacode/inova-api/pull/42',
    );
    assert.equal(
      buildGithubItemUrl('inovacode/inova-api', 'issue', 17),
      'https://github.com/inovacode/inova-api/issues/17',
    );
  });

  await it('extracts issue keys from branch names and PR titles', () => {
    assert.deepEqual(
      extractIssueKeysFromText('feat/inova-12-oauth and CORE-4 + inova-12', 'INOVA'),
      ['INOVA-12'],
    );
    assert.deepEqual(extractIssueKeysFromText('[APP-3] Fix bug (OPS-9)'), ['APP-3', 'OPS-9']);
  });
});
