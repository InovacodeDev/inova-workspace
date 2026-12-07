import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import type { SQLInputValue } from 'node:sqlite';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { generateAiConnectorSecret } from '@inovamail/db';
import { parseIssueSearchQuery, parseYouTrackCommand } from './server/queryParser.ts';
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

type KanbanTestEnv = Env & {
  CF_ACCESS_AUD?: string;
  LOCAL_DEV_AUTH?: string;
  LOCAL_DEV_USER_EMAIL?: string;
};

function createMockEnv(d1: D1Database, overrides: Partial<KanbanTestEnv> = {}): KanbanTestEnv {
  return {
    DB: d1,
    BUCKET: {} as R2Bucket,
    ASSETS: {
      fetch: () => Promise.resolve(new Response('ok')),
    } as unknown as Fetcher,
    APP_URL: 'https://flow.inovacode.dev',
    ALLOWED_EMAIL_DOMAIN: 'inovacode.dev',
    CF_TEAM_DOMAIN: 'https://inovacode-dev.cloudflareaccess.com',
    ...overrides,
  };
}

async function createJwtTestHarness() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'kanban-test-key';
  jwk.alg = 'RS256';
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const testApp = createApp({ jwks });

  async function signToken(email: string): Promise<string> {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: 'RS256', kid: 'kanban-test-key' })
      .setIssuer('https://inovacode-dev.cloudflareaccess.com')
      .setAudience('kanban-aud-test')
      .setSubject(`sub-${email}`)
      .setExpirationTime('10m')
      .sign(privateKey);
  }

  return { testApp, signToken };
}

void describe('youtrack query and command parser', async () => {
  await it('parses structured query tokens and free text', () => {
    const parsed = parseIssueSearchQuery(
      'status:in_progress priority:critical type:bug assignee:me sprint:active label:d1 timeout',
    );
    assert.deepEqual(parsed.statuses, ['in_progress']);
    assert.deepEqual(parsed.priorities, ['critical']);
    assert.deepEqual(parsed.types, ['bug']);
    assert.deepEqual(parsed.assigneeTerms, ['me']);
    assert.equal(parsed.sprintFilter, 'active');
    assert.deepEqual(parsed.labels, ['d1']);
    assert.deepEqual(parsed.textTerms, ['timeout']);
  });

  await it('parses multi-action YouTrack commands and rejects invalid tokens', () => {
    const okResult = parseYouTrackCommand(
      'status in_review priority high points 8 assign me +label backend -label wip',
    );
    assert.equal(okResult.ok, true);
    if (okResult.ok) {
      assert.equal(okResult.patch.status, 'in_review');
      assert.equal(okResult.patch.priority, 'high');
      assert.equal(okResult.patch.storyPoints, 8);
      assert.equal(okResult.patch.assigneeTarget, 'me');
      assert.deepEqual(okResult.patch.addLabels, ['backend']);
      assert.deepEqual(okResult.patch.removeLabels, ['wip']);
    }

    const badResult = parseYouTrackCommand('status unknown_state');
    assert.equal(badResult.ok, false);
  });
});

void describe('inovakanban worker routes', async () => {
  await it('returns public health payload on GET /api/v1/health', async () => {
    const { d1 } = createSqliteD1();
    const response = await app.fetch(
      new Request('https://flow.inovacode.dev/api/v1/health'),
      createMockEnv(d1),
    );
    assert.equal(response.status, 200);
    const body = await response.json<{ ok: boolean; app: string }>();
    assert.deepEqual(body, { ok: true, app: 'inovakanban' });
  });

  await it('enforces Access auth, disabled blocking, and kanban feature flag', async () => {
    const { d1, sqlite } = createSqliteD1();
    const { testApp, signToken } = await createJwtTestHarness();
    const env = createMockEnv(d1, { CF_ACCESS_AUD: 'kanban-aud-test' });

    const unauth = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects'),
      env,
    );
    assert.equal(unauth.status, 401);

    const adminToken = await signToken('admin@inovacode.dev');
    const adminMe = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );
    assert.equal(adminMe.status, 200);

    const memberToken = await signToken('dev@inovacode.dev');
    const memberMeRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': memberToken },
      }),
      env,
    );
    const memberMe = await memberMeRes.json<{ user: { id: string } }>();

    sqlite
      .prepare(
        'INSERT INTO user_app_access (id, user_id, feature_key, enabled, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('ov-kanban-deny', memberMe.user.id, 'kanban', 0, Date.now());

    const blockedFeatureRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects', {
        headers: { 'cf-access-jwt-assertion': memberToken },
      }),
      env,
    );
    assert.equal(blockedFeatureRes.status, 403);
    const blockedJson = await blockedFeatureRes.json<{ code: string }>();
    assert.equal(blockedJson.code, 'feature_disabled');

    sqlite.prepare('UPDATE users SET status = ? WHERE id = ?').run('disabled', memberMe.user.id);
    const disabledRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': memberToken },
      }),
      env,
    );
    assert.equal(disabledRes.status, 403);

    const auditRow = sqlite
      .prepare(
        'SELECT action, status FROM audit_logs WHERE actor_user_id = ? ORDER BY created_at DESC LIMIT 1',
      )
      .get(memberMe.user.id) as { action: string; status: string } | undefined;
    assert.equal(auditRow?.action, 'kanban.auth.denied');
    assert.equal(auditRow?.status, 'failure');
  });

  await it('handles projects, atomic sequential keys, cycle checks, YouTrack commands, sprints with rollover, and metrics', async () => {
    const { d1 } = createSqliteD1();
    const { testApp, signToken } = await createJwtTestHarness();
    const env = createMockEnv(d1, { CF_ACCESS_AUD: 'kanban-aud-test' });

    const adminToken = await signToken('admin@inovacode.dev');
    const viewerToken = await signToken('leitor@inovacode.dev');
    const adminHeaders = {
      'cf-access-jwt-assertion': adminToken,
      'content-type': 'application/json',
    };
    const viewerHeaders = {
      'cf-access-jwt-assertion': viewerToken,
      'content-type': 'application/json',
    };

    await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/me', { headers: adminHeaders }),
      env,
    );
    const viewerMeRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/me', { headers: viewerHeaders }),
      env,
    );
    const viewerMe = await viewerMeRes.json<{ user: { id: string } }>();

    const createProjRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          key: 'DEV',
          name: 'Desenvolvimento',
          boardType: 'scrum',
        }),
      }),
      env,
    );
    assert.equal(createProjRes.status, 201);
    const createdProj = await createProjRes.json<{
      project: { id: string; key: string; columns: Array<{ statusKey: string }> };
    }>();
    assert.equal(createdProj.project.key, 'DEV');
    assert.equal(createdProj.project.columns.length, 5);

    const dupProjRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ key: 'DEV', name: 'Duplicado' }),
      }),
      env,
    );
    assert.equal(dupProjRes.status, 409);

    await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${createdProj.project.id}/members`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ userId: viewerMe.user.id, role: 'viewer' }),
      }),
      env,
    );

    const viewerCreateIssue = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${createdProj.project.id}/issues`, {
        method: 'POST',
        headers: viewerHeaders,
        body: JSON.stringify({ title: 'Bloqueado para viewer' }),
      }),
      env,
    );
    assert.equal(viewerCreateIssue.status, 403);

    const sprint1Res = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${createdProj.project.id}/sprints`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Sprint 1', goal: 'Entregar MVP' }),
      }),
      env,
    );
    assert.equal(sprint1Res.status, 201);
    const sprint1 = await sprint1Res.json<{ sprint: { id: string } }>();

    const sprint2Res = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${createdProj.project.id}/sprints`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Sprint 2' }),
      }),
      env,
    );
    const sprint2 = await sprint2Res.json<{ sprint: { id: string } }>();

    const startSprint1 = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/sprints/${sprint1.sprint.id}/start`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({}),
      }),
      env,
    );
    assert.equal(startSprint1.status, 200);

    const startSprint2Conflict = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/sprints/${sprint2.sprint.id}/start`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({}),
      }),
      env,
    );
    assert.equal(startSprint2Conflict.status, 409);

    const issue1Res = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${createdProj.project.id}/issues`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Configurar pipeline',
          type: 'story',
          status: 'todo',
          sprintId: sprint1.sprint.id,
          storyPoints: 5,
        }),
      }),
      env,
    );
    assert.equal(issue1Res.status, 201);
    const issue1 = await issue1Res.json<{ issue: { id: string; issueKey: string } }>();
    assert.equal(issue1.issue.issueKey, 'DEV-1');

    const issue2Res = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${createdProj.project.id}/issues`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Subtarefa de lint',
          type: 'subtask',
          status: 'todo',
          sprintId: sprint1.sprint.id,
          parentId: issue1.issue.id,
        }),
      }),
      env,
    );
    assert.equal(issue2Res.status, 201);
    const issue2 = await issue2Res.json<{ issue: { id: string; issueKey: string } }>();
    assert.equal(issue2.issue.issueKey, 'DEV-2');

    const cycleRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/issues/${issue1.issue.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ parentId: issue2.issue.id }),
      }),
      env,
    );
    assert.equal(cycleRes.status, 400);

    const cmdRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/issues/${issue1.issue.id}/command`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          command: 'status in_progress priority critical points 8 assign me +label urgente',
        }),
      }),
      env,
    );
    assert.equal(cmdRes.status, 200);
    const cmdBody = await cmdRes.json<{
      issue: { status: string; priority: string; storyPoints: number; labels: string[] };
    }>();
    assert.equal(cmdBody.issue.status, 'in_progress');
    assert.equal(cmdBody.issue.priority, 'critical');
    assert.equal(cmdBody.issue.storyPoints, 8);
    assert.ok(cmdBody.issue.labels.includes('urgente'));

    const searchRes = await testApp.fetch(
      new Request(
        `https://flow.inovacode.dev/api/v1/projects/${createdProj.project.id}/issues?q=${encodeURIComponent(
          'status:in_progress priority:critical label:urgente assignee:me',
        )}`,
        { headers: adminHeaders },
      ),
      env,
    );
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json<{ issues: Array<{ id: string }> }>();
    assert.equal(searchBody.issues.length, 1);
    assert.equal(searchBody.issues[0]?.id, issue1.issue.id);

    const doneRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/issues/${issue2.issue.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ status: 'done' }),
      }),
      env,
    );
    assert.equal(doneRes.status, 200);
    const doneBody = await doneRes.json<{ issue: { resolvedAt: string | null } }>();
    assert.ok(doneBody.issue.resolvedAt);

    const completeSprintRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/sprints/${sprint1.sprint.id}/complete`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ rolloverSprintId: sprint2.sprint.id }),
      }),
      env,
    );
    assert.equal(completeSprintRes.status, 200);
    const completeBody = await completeSprintRes.json<{
      completedIssues: number;
      rolledOverIssues: number;
    }>();
    assert.equal(completeBody.completedIssues, 1);
    assert.equal(completeBody.rolledOverIssues, 1);

    const detailRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/issues/${issue1.issue.id}`, {
        headers: adminHeaders,
      }),
      env,
    );
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json<{
      issue: { sprintId: string | null };
      activities: Array<{ field: string }>;
    }>();
    assert.equal(detailBody.issue.sprintId, sprint2.sprint.id);
    assert.ok(detailBody.activities.some((a) => a.field === 'sprint'));

    const metricsRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${createdProj.project.id}/metrics`, {
        headers: adminHeaders,
      }),
      env,
    );
    assert.equal(metricsRes.status, 200);
    const metricsBody = await metricsRes.json<{ totals: { issues: number; doneIssues: number } }>();
    assert.equal(metricsBody.totals.issues, 2);
    assert.equal(metricsBody.totals.doneIssues, 1);
  });

  await it('authenticates AI connectors via Bearer token on REST and MCP server with global and user modes', async () => {
    const { d1, sqlite } = createSqliteD1();
    const { testApp, signToken } = await createJwtTestHarness();
    const env = createMockEnv(d1, { CF_ACCESS_AUD: 'kanban-aud-test' });

    const adminToken = await signToken('admin@inovacode.dev');
    const adminMeRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );
    const adminMe = await adminMeRes.json<{ user: { id: string } }>();

    const now = Date.now();
    const aiUserId = 'user-ai-claude';
    sqlite
      .prepare(
        'INSERT INTO users (id, email, name, role, status, activated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(aiUserId, 'claude@inovacode.dev', 'Agente Claude', 'member', 'active', now, now);
    sqlite
      .prepare(
        'INSERT INTO calendars (id, owner_id, name, tone, color, visible, time_zone) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'cal-admin',
        adminMe.user.id,
        'Agenda Admin',
        'primary',
        '#5B33E6',
        1,
        'America/Sao_Paulo',
      );
    sqlite
      .prepare(
        'INSERT INTO doc_spaces (id, key, name, description, icon, tone, visibility, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'sp-eng',
        'ENG',
        'Engenharia',
        'Specs',
        'BookOpen',
        'primary',
        'workspace',
        adminMe.user.id,
        now,
        now,
      );

    const appProjRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ key: 'APP', name: 'App Principal', boardType: 'kanban' }),
      }),
      env,
    );
    const appProj = await appProjRes.json<{ project: { id: string } }>();

    const secretProjRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ key: 'SEC', name: 'Segurança Privada', boardType: 'kanban' }),
      }),
      env,
    );
    const secretProj = await secretProjRes.json<{ project: { id: string } }>();

    await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${appProj.project.id}/members`, {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': adminToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ userId: aiUserId, role: 'member' }),
      }),
      env,
    );

    const globalSecret = await generateAiConnectorSecret();
    const userSecret = await generateAiConnectorSecret();
    const readonlySecret = await generateAiConnectorSecret();

    sqlite
      .prepare(
        'INSERT INTO ai_connectors (id, name, provider, mode, user_id, token_prefix, token_hash, scopes_json, project_ids_json, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'conn-global',
        'Global MCP',
        'mcp',
        'global',
        adminMe.user.id,
        globalSecret.tokenPrefix,
        globalSecret.tokenHash,
        JSON.stringify([
          'kanban:read',
          'kanban:write',
          'docs:read',
          'docs:write',
          'calendar:read',
          'calendar:write',
        ]),
        '[]',
        'active',
        adminMe.user.id,
        now,
        now,
      );

    sqlite
      .prepare(
        'INSERT INTO ai_connectors (id, name, provider, mode, user_id, token_prefix, token_hash, scopes_json, project_ids_json, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'conn-user',
        'Claude User',
        'claude',
        'user',
        aiUserId,
        userSecret.tokenPrefix,
        userSecret.tokenHash,
        JSON.stringify(['kanban:read', 'kanban:write']),
        '[]',
        'active',
        adminMe.user.id,
        now,
        now,
      );

    sqlite
      .prepare(
        'INSERT INTO ai_connectors (id, name, provider, mode, user_id, token_prefix, token_hash, scopes_json, project_ids_json, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'conn-ro',
        'Read Only MCP',
        'custom',
        'global',
        adminMe.user.id,
        readonlySecret.tokenPrefix,
        readonlySecret.tokenHash,
        JSON.stringify(['kanban:read']),
        '[]',
        'active',
        adminMe.user.id,
        now,
        now,
      );

    const optionsRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', { method: 'OPTIONS' }),
      env,
    );
    assert.equal(optionsRes.status, 204);

    const initRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${userSecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {},
        }),
      }),
      env,
    );
    assert.equal(initRes.status, 200);
    const initBody = await initRes.json<{
      result: { serverInfo: { name: string } };
    }>();
    assert.equal(initBody.result.serverInfo.name, 'inova-workspace-mcp');

    const roToolsRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${readonlySecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      }),
      env,
    );
    const roToolsBody = await roToolsRes.json<{
      result: { tools: Array<{ name: string }> };
    }>();
    const roToolNames = roToolsBody.result.tools.map((t) => t.name);
    assert.ok(roToolNames.includes('kanban_list_projects'));
    assert.equal(roToolNames.includes('kanban_create_issue'), false);

    const roRestWrite = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${readonlySecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ key: 'FAIL', name: 'Blocked' }),
      }),
      env,
    );
    assert.equal(roRestWrite.status, 403);
    const roErr = await roRestWrite.json<{ code: string }>();
    assert.equal(roErr.code, 'insufficient_scope');

    const userCreateIssueRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${userSecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'kanban_create_issue',
            arguments: {
              projectKey: 'APP',
              title: 'Implementar OAuth Google',
              type: 'story',
              priority: 'high',
              assignToSelf: true,
              labels: ['oauth', 'ia'],
            },
          },
        }),
      }),
      env,
    );
    assert.equal(userCreateIssueRes.status, 200);
    const createdIssueRpc = await userCreateIssueRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(createdIssueRpc.result.isError, undefined);
    const createdIssuePayload = JSON.parse(createdIssueRpc.result.content[0]?.text ?? '{}') as {
      issue: { issueKey: string; reporterId: string; assigneeId: string };
    };
    assert.equal(createdIssuePayload.issue.issueKey, 'APP-1');
    assert.equal(createdIssuePayload.issue.reporterId, aiUserId);
    assert.equal(createdIssuePayload.issue.assigneeId, aiUserId);

    const userCommentRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${userSecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'kanban_add_comment',
            arguments: {
              issueKey: 'APP-1',
              body: 'Tarefa estruturada pelo Agente Claude.',
            },
          },
        }),
      }),
      env,
    );
    const commentPayload = await userCommentRes.json<{
      result: { content: Array<{ text: string }> };
    }>();
    const parsedComment = JSON.parse(commentPayload.result.content[0]?.text ?? '{}') as {
      comment: { authorId: string };
    };
    assert.equal(parsedComment.comment.authorId, aiUserId);

    const secretBlockedRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${userSecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'kanban_list_issues',
            arguments: { projectId: secretProj.project.id },
          },
        }),
      }),
      env,
    );
    const secretBlockedBody = await secretBlockedRes.json<{
      result: { isError?: boolean };
    }>();
    assert.equal(secretBlockedBody.result.isError, true);

    const globalCreateProjRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${globalSecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'kanban_create_project',
            arguments: { key: 'BILL', name: 'Billing Service', boardType: 'kanban' },
          },
        }),
      }),
      env,
    );
    const globalCreateProjRpc = await globalCreateProjRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(globalCreateProjRpc.result.isError, undefined);
    const createdBill = JSON.parse(globalCreateProjRpc.result.content[0]?.text ?? '{}') as {
      project: { key: string };
    };
    assert.equal(createdBill.project.key, 'BILL');

    const globalDocsRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${globalSecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: {
            name: 'docs_upsert_page',
            arguments: {
              spaceKey: 'ENG',
              title: 'Arquitetura Billing',
              contentMarkdown: '# Billing\nServiço conectado ao Kanban.',
            },
          },
        }),
      }),
      env,
    );
    const globalDocsRpc = await globalDocsRes.json<{
      result: { isError?: boolean };
    }>();
    assert.equal(globalDocsRpc.result.isError, undefined);

    const globalCalRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${globalSecret.rawToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 8,
          method: 'tools/call',
          params: {
            name: 'calendar_create_event',
            arguments: {
              title: 'Review Sprint Billing',
              startsAt: '2026-11-20T14:00:00.000Z',
              endsAt: '2026-11-20T15:00:00.000Z',
            },
          },
        }),
      }),
      env,
    );
    const globalCalRpc = await globalCalRes.json<{
      result: { isError?: boolean };
    }>();
    assert.equal(globalCalRpc.result.isError, undefined);

    sqlite.prepare('UPDATE ai_connectors SET status = ? WHERE id = ?').run('revoked', 'conn-ro');
    const revokedRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects', {
        headers: { authorization: `Bearer ${readonlySecret.rawToken}` },
      }),
      env,
    );
    assert.equal(revokedRes.status, 401);
    const revokedBody = await revokedRes.json<{ code: string }>();
    assert.equal(revokedBody.code, 'connector_revoked');
  });

  await it('links GitHub repositories, auto-links issues and PRs by KEY-N, auto-transitions status, creates Flow tasks from GitHub, and exposes MCP tools', async () => {
    const { d1, sqlite } = createSqliteD1();
    const { testApp, signToken } = await createJwtTestHarness();
    const env = createMockEnv(d1, { CF_ACCESS_AUD: 'kanban-aud-test' });

    const adminToken = await signToken('admin@inovacode.dev');
    const adminHeaders = {
      'cf-access-jwt-assertion': adminToken,
      'content-type': 'application/json',
    };

    const meRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/me', { headers: adminHeaders }),
      env,
    );
    const me = await meRes.json<{ user: { id: string } }>();

    const projRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/projects', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ key: 'FLOW', name: 'InovaFlow Core', boardType: 'kanban' }),
      }),
      env,
    );
    assert.equal(projRes.status, 201);
    const projBody = await projRes.json<{ project: { id: string; key: string } }>();

    const issueRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/projects/${projBody.project.id}/issues`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ title: 'Autenticação OAuth GitHub', status: 'todo' }),
      }),
      env,
    );
    assert.equal(issueRes.status, 201);
    const issueBody = await issueRes.json<{ issue: { id: string; issueKey: string } }>();
    assert.equal(issueBody.issue.issueKey, 'FLOW-1');

    const linkRepoRes = await testApp.fetch(
      new Request(
        `https://flow.inovacode.dev/api/v1/projects/${projBody.project.id}/github/repos`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            repoFullName: 'inovacode/inova-flow',
            defaultBranch: 'main',
            autoLinkByKey: true,
            autoMoveStatus: true,
          }),
        },
      ),
      env,
    );
    assert.equal(linkRepoRes.status, 201);

    const openPrRes = await testApp.fetch(
      new Request(
        `https://flow.inovacode.dev/api/v1/projects/${projBody.project.id}/github/links`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            repoFullName: 'inovacode/inova-flow',
            kind: 'pull_request',
            number: 42,
            title: 'feat(FLOW-1): implementar vínculo GitHub',
            state: 'open',
            branchName: 'feat/flow-1-github',
          }),
        },
      ),
      env,
    );
    assert.equal(openPrRes.status, 201);
    const openPrBody = await openPrRes.json<{
      item: {
        id: string;
        issueId: string | null;
        linkedIssue: { issueKey: string } | null;
      };
      autoLinked: boolean;
      statusUpdated: string | null;
    }>();
    assert.equal(openPrBody.autoLinked, true);
    assert.equal(openPrBody.item.linkedIssue?.issueKey, 'FLOW-1');
    assert.equal(openPrBody.statusUpdated, 'in_review');

    const mergePrRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/github/links/${openPrBody.item.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ state: 'merged' }),
      }),
      env,
    );
    assert.equal(mergePrRes.status, 200);
    const mergePrBody = await mergePrRes.json<{ statusUpdated: string | null }>();
    assert.equal(mergePrBody.statusUpdated, 'done');

    const detailRes = await testApp.fetch(
      new Request(`https://flow.inovacode.dev/api/v1/issues/${issueBody.issue.id}`, {
        headers: adminHeaders,
      }),
      env,
    );
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json<{
      issue: { status: string };
      githubLinks: Array<{ number: number; state: string }>;
    }>();
    assert.equal(detailBody.issue.status, 'done');
    assert.equal(detailBody.githubLinks.length, 1);
    assert.equal(detailBody.githubLinks[0]?.number, 42);
    assert.equal(detailBody.githubLinks[0]?.state, 'merged');

    const unlinkedIssueRes = await testApp.fetch(
      new Request(
        `https://flow.inovacode.dev/api/v1/projects/${projBody.project.id}/github/links`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            repoFullName: 'inovacode/inova-flow',
            kind: 'issue',
            number: 55,
            title: 'Bug no webhook de push',
            state: 'open',
          }),
        },
      ),
      env,
    );
    assert.equal(unlinkedIssueRes.status, 201);
    const unlinkedIssueBody = await unlinkedIssueRes.json<{
      item: { id: string; issueId: string | null };
    }>();
    assert.equal(unlinkedIssueBody.item.issueId, null);

    const createFlowRes = await testApp.fetch(
      new Request(
        `https://flow.inovacode.dev/api/v1/github/links/${unlinkedIssueBody.item.id}/create-issue`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ type: 'bug', priority: 'high' }),
        },
      ),
      env,
    );
    assert.equal(createFlowRes.status, 201);
    const createFlowBody = await createFlowRes.json<{
      issue: { issueKey: string };
      item: { linkedIssue: { issueKey: string } | null };
    }>();
    assert.equal(createFlowBody.issue.issueKey, 'FLOW-2');
    assert.equal(createFlowBody.item.linkedIssue?.issueKey, 'FLOW-2');

    const now = Date.now();
    const mcpSecret = await generateAiConnectorSecret();
    sqlite
      .prepare(
        'INSERT INTO ai_connectors (id, name, provider, mode, user_id, token_prefix, token_hash, scopes_json, project_ids_json, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'conn-gh-mcp',
        'GitHub MCP',
        'mcp',
        'global',
        me.user.id,
        mcpSecret.tokenPrefix,
        mcpSecret.tokenHash,
        JSON.stringify(['kanban:read', 'kanban:write']),
        '[]',
        'active',
        me.user.id,
        now,
        now,
      );

    const mcpHeaders = {
      authorization: `Bearer ${mcpSecret.rawToken}`,
      'content-type': 'application/json',
    };

    const mcpLinkRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: mcpHeaders,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'github_link_issue_or_pr',
            arguments: {
              projectKey: 'FLOW',
              repoFullName: 'inovacode/inova-flow',
              kind: 'issue',
              number: 77,
              title: 'Melhorar filtros de PR',
              state: 'open',
            },
          },
        }),
      }),
      env,
    );
    const mcpLinkRpc = await mcpLinkRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(mcpLinkRpc.result.isError, undefined);
    const mcpLinkData = JSON.parse(mcpLinkRpc.result.content[0]?.text ?? '{}') as {
      item: { id: string };
    };

    const mcpCreateIssueRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: mcpHeaders,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'github_create_flow_issue_from_github',
            arguments: {
              linkId: mcpLinkData.item.id,
              type: 'story',
              priority: 'medium',
            },
          },
        }),
      }),
      env,
    );
    const mcpCreateIssueRpc = await mcpCreateIssueRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(mcpCreateIssueRpc.result.isError, undefined);
    const mcpCreateIssueData = JSON.parse(mcpCreateIssueRpc.result.content[0]?.text ?? '{}') as {
      issue: { issueKey: string };
    };
    assert.equal(mcpCreateIssueData.issue.issueKey, 'FLOW-3');

    const mcpListRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        method: 'POST',
        headers: mcpHeaders,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'github_list_project_items',
            arguments: { projectKey: 'FLOW' },
          },
        }),
      }),
      env,
    );
    const mcpListRpc = await mcpListRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(mcpListRpc.result.isError, undefined);
    const mcpListData = JSON.parse(mcpListRpc.result.content[0]?.text ?? '{}') as {
      repos: Array<{ id: string }>;
      items: Array<{ number: number }>;
    };
    assert.equal(mcpListData.repos.length, 1);
    assert.equal(mcpListData.items.length, 3);
  });

  await it('allows admin tokens to create and manage InovaAtlas spaces via MCP while blocking non-admin tokens', async () => {
    const { d1, sqlite } = createSqliteD1();
    const { testApp, signToken } = await createJwtTestHarness();
    const deletedR2Keys: string[] = [];
    const env = createMockEnv(d1, {
      CF_ACCESS_AUD: 'kanban-aud-test',
      BUCKET: {
        delete(key: string) {
          deletedR2Keys.push(key);
          return Promise.resolve();
        },
      } as unknown as R2Bucket,
    });

    const adminToken = await signToken('admin@inovacode.dev');
    const adminMeRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );
    const adminMe = await adminMeRes.json<{ user: { id: string } }>();

    const now = Date.now();
    const memberUserId = 'user-member-atlas';
    const disabledUserId = 'user-disabled-atlas';
    sqlite
      .prepare(
        'INSERT INTO users (id, email, name, role, status, activated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(memberUserId, 'member@inovacode.dev', 'Membro Atlas', 'member', 'active', now, now);
    sqlite
      .prepare(
        'INSERT INTO users (id, email, name, role, status, activated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        disabledUserId,
        'disabled@inovacode.dev',
        'Conta Desativada',
        'member',
        'disabled',
        now,
        now,
      );

    const adminUserSecret = await generateAiConnectorSecret();
    const adminReadOnlySecret = await generateAiConnectorSecret();
    const memberWriteSecret = await generateAiConnectorSecret();

    sqlite
      .prepare(
        'INSERT INTO ai_connectors (id, name, provider, mode, user_id, token_prefix, token_hash, scopes_json, project_ids_json, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'conn-admin-user',
        'Admin Vinculado',
        'mcp',
        'user',
        adminMe.user.id,
        adminUserSecret.tokenPrefix,
        adminUserSecret.tokenHash,
        JSON.stringify(['docs:read', 'docs:write']),
        '[]',
        'active',
        adminMe.user.id,
        now,
        now,
      );

    sqlite
      .prepare(
        'INSERT INTO ai_connectors (id, name, provider, mode, user_id, token_prefix, token_hash, scopes_json, project_ids_json, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'conn-admin-ro',
        'Admin Leitura Docs',
        'mcp',
        'user',
        adminMe.user.id,
        adminReadOnlySecret.tokenPrefix,
        adminReadOnlySecret.tokenHash,
        JSON.stringify(['docs:read']),
        '[]',
        'active',
        adminMe.user.id,
        now,
        now,
      );

    sqlite
      .prepare(
        'INSERT INTO ai_connectors (id, name, provider, mode, user_id, token_prefix, token_hash, scopes_json, project_ids_json, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'conn-member-write',
        'Membro Docs Escrita',
        'mcp',
        'user',
        memberUserId,
        memberWriteSecret.tokenPrefix,
        memberWriteSecret.tokenHash,
        JSON.stringify(['docs:read', 'docs:write']),
        '[]',
        'active',
        adminMe.user.id,
        now,
        now,
      );

    const callMcp = async (
      token: string,
      method: string,
      params?: Record<string, unknown>,
    ): Promise<Response> =>
      testApp.fetch(
        new Request('https://flow.inovacode.dev/api/v1/mcp', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        }),
        env,
      );

    const memberGetRes = await testApp.fetch(
      new Request('https://flow.inovacode.dev/api/v1/mcp', {
        headers: { authorization: `Bearer ${memberWriteSecret.rawToken}` },
      }),
      env,
    );
    assert.equal(memberGetRes.status, 200);
    const memberGetBody = await memberGetRes.json<{ tools: Array<{ name: string }> }>();
    const memberGetNames = memberGetBody.tools.map((t) => t.name);
    assert.ok(memberGetNames.includes('docs_list_spaces'));
    assert.ok(memberGetNames.includes('docs_upsert_page'));
    assert.equal(memberGetNames.includes('docs_create_space'), false);
    assert.equal(memberGetNames.includes('docs_update_space'), false);
    assert.equal(memberGetNames.includes('docs_delete_space'), false);
    assert.equal(memberGetNames.includes('docs_manage_space_members'), false);

    const memberCreateRes = await callMcp(memberWriteSecret.rawToken, 'tools/call', {
      name: 'docs_create_space',
      arguments: { key: 'NOPE', name: 'Bloqueado' },
    });
    const memberCreateRpc = await memberCreateRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(memberCreateRpc.result.isError, true);
    assert.match(memberCreateRpc.result.content[0]?.text ?? '', /administrador/i);

    const adminToolsRes = await callMcp(adminUserSecret.rawToken, 'tools/list');
    const adminToolsBody = await adminToolsRes.json<{
      result: { tools: Array<{ name: string }> };
    }>();
    const adminToolNames = adminToolsBody.result.tools.map((t) => t.name);
    assert.ok(adminToolNames.includes('docs_list_spaces'));
    assert.ok(adminToolNames.includes('docs_create_space'));
    assert.ok(adminToolNames.includes('docs_update_space'));
    assert.ok(adminToolNames.includes('docs_delete_space'));
    assert.ok(adminToolNames.includes('docs_manage_space_members'));

    const adminRoToolsRes = await callMcp(adminReadOnlySecret.rawToken, 'tools/list');
    const adminRoToolsBody = await adminRoToolsRes.json<{
      result: { tools: Array<{ name: string }> };
    }>();
    const adminRoToolNames = adminRoToolsBody.result.tools.map((t) => t.name);
    assert.ok(adminRoToolNames.includes('docs_list_spaces'));
    assert.ok(adminRoToolNames.includes('docs_manage_space_members'));
    assert.equal(adminRoToolNames.includes('docs_create_space'), false);

    const createSpaceRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_create_space',
      arguments: {
        key: 'arch',
        name: 'Arquitetura',
        description: 'Decisões e ADRs da plataforma',
        tone: 'secondary',
        visibility: 'restricted',
      },
    });
    const createSpaceRpc = await createSpaceRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(createSpaceRpc.result.isError, undefined);
    const createdSpacePayload = JSON.parse(createSpaceRpc.result.content[0]?.text ?? '{}') as {
      space: { id: string; key: string; name: string; visibility: string; pageCount: number };
      homePageId: string;
    };
    assert.equal(createdSpacePayload.space.key, 'ARCH');
    assert.equal(createdSpacePayload.space.visibility, 'restricted');
    assert.equal(createdSpacePayload.space.pageCount, 1);
    assert.ok(createdSpacePayload.homePageId);

    const dupSpaceRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_create_space',
      arguments: { key: 'ARCH', name: 'Duplicado' },
    });
    const dupSpaceRpc = await dupSpaceRes.json<{ result: { isError?: boolean } }>();
    assert.equal(dupSpaceRpc.result.isError, true);

    const memberListBefore = await callMcp(memberWriteSecret.rawToken, 'tools/call', {
      name: 'docs_list_spaces',
      arguments: {},
    });
    const memberListBeforePayload = JSON.parse(
      (await memberListBefore.json<{ result: { content: Array<{ text: string }> } }>()).result
        .content[0]?.text ?? '{}',
    ) as { spaces: Array<{ key: string }> };
    assert.equal(
      memberListBeforePayload.spaces.some((sp) => sp.key === 'ARCH'),
      false,
    );

    const adminRoUpsertBlocked = await callMcp(adminReadOnlySecret.rawToken, 'tools/call', {
      name: 'docs_manage_space_members',
      arguments: {
        action: 'upsert',
        spaceKey: 'ARCH',
        userEmail: 'member@inovacode.dev',
        role: 'editor',
      },
    });
    const adminRoUpsertRpc = await adminRoUpsertBlocked.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(adminRoUpsertRpc.result.isError, true);
    assert.match(adminRoUpsertRpc.result.content[0]?.text ?? '', /docs:write/);

    const addMemberRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_manage_space_members',
      arguments: {
        action: 'upsert',
        spaceKey: 'ARCH',
        userEmail: 'member@inovacode.dev',
        role: 'editor',
      },
    });
    const addMemberRpc = await addMemberRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(addMemberRpc.result.isError, undefined);
    const addedMember = JSON.parse(addMemberRpc.result.content[0]?.text ?? '{}') as {
      member: { userId: string; role: string };
    };
    assert.equal(addedMember.member.userId, memberUserId);
    assert.equal(addedMember.member.role, 'editor');

    const disabledMemberRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_manage_space_members',
      arguments: {
        action: 'upsert',
        spaceKey: 'ARCH',
        userId: disabledUserId,
        role: 'viewer',
      },
    });
    const disabledMemberRpc = await disabledMemberRes.json<{ result: { isError?: boolean } }>();
    assert.equal(disabledMemberRpc.result.isError, true);

    const memberListAfter = await callMcp(memberWriteSecret.rawToken, 'tools/call', {
      name: 'docs_list_spaces',
      arguments: { spaceKey: 'ARCH', includeMembers: true },
    });
    const memberListAfterPayload = JSON.parse(
      (await memberListAfter.json<{ result: { content: Array<{ text: string }> } }>()).result
        .content[0]?.text ?? '{}',
    ) as { spaces: Array<{ key: string; members?: Array<{ userId: string }> }> };
    assert.equal(memberListAfterPayload.spaces.length, 1);
    assert.equal(memberListAfterPayload.spaces[0]?.members?.length, 2);

    const listMembersRoRes = await callMcp(adminReadOnlySecret.rawToken, 'tools/call', {
      name: 'docs_manage_space_members',
      arguments: { action: 'list', spaceKey: 'ARCH' },
    });
    const listMembersRoRpc = await listMembersRoRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(listMembersRoRpc.result.isError, undefined);
    const membersPayload = JSON.parse(listMembersRoRpc.result.content[0]?.text ?? '{}') as {
      members: Array<{ userId: string; role: string }>;
    };
    assert.equal(membersPayload.members.length, 2);

    const removeCreatorRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_manage_space_members',
      arguments: { action: 'remove', spaceKey: 'ARCH', userId: adminMe.user.id },
    });
    const removeCreatorRpc = await removeCreatorRes.json<{ result: { isError?: boolean } }>();
    assert.equal(removeCreatorRpc.result.isError, true);

    const removeMemberRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_manage_space_members',
      arguments: { action: 'remove', spaceKey: 'ARCH', userEmail: 'member@inovacode.dev' },
    });
    const removeMemberRpc = await removeMemberRes.json<{ result: { isError?: boolean } }>();
    assert.equal(removeMemberRpc.result.isError, undefined);

    const updateSpaceRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_update_space',
      arguments: {
        spaceId: createdSpacePayload.space.id,
        name: 'Arquitetura & Plataforma',
        visibility: 'workspace',
        tone: 'accent',
      },
    });
    const updateSpaceRpc = await updateSpaceRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(updateSpaceRpc.result.isError, undefined);
    const updatedSpacePayload = JSON.parse(updateSpaceRpc.result.content[0]?.text ?? '{}') as {
      space: { name: string; visibility: string; tone: string };
    };
    assert.equal(updatedSpacePayload.space.name, 'Arquitetura & Plataforma');
    assert.equal(updatedSpacePayload.space.visibility, 'workspace');
    assert.equal(updatedSpacePayload.space.tone, 'accent');

    const upsertInNewSpaceRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_upsert_page',
      arguments: {
        spaceKey: 'ARCH',
        title: 'ADR-001 Mensageria',
        contentMarkdown: '# ADR-001\nDecisão de arquitetura.',
      },
    });
    const upsertInNewSpaceRpc = await upsertInNewSpaceRes.json<{ result: { isError?: boolean } }>();
    assert.equal(upsertInNewSpaceRpc.result.isError, undefined);

    sqlite
      .prepare(
        'INSERT INTO doc_page_attachments (id, page_id, uploaded_by, filename, mime_type, size_bytes, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'att-arch-1',
        createdSpacePayload.homePageId,
        adminMe.user.id,
        'diagram.png',
        'image/png',
        512,
        'docs/arch/diagram.png',
        now,
      );

    const badDeleteRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_delete_space',
      arguments: { spaceKey: 'ARCH', confirmKey: 'WRONG' },
    });
    const badDeleteRpc = await badDeleteRes.json<{ result: { isError?: boolean } }>();
    assert.equal(badDeleteRpc.result.isError, true);

    const deleteSpaceRes = await callMcp(adminUserSecret.rawToken, 'tools/call', {
      name: 'docs_delete_space',
      arguments: { spaceKey: 'ARCH', confirmKey: 'ARCH' },
    });
    const deleteSpaceRpc = await deleteSpaceRes.json<{
      result: { content: Array<{ text: string }>; isError?: boolean };
    }>();
    assert.equal(deleteSpaceRpc.result.isError, undefined);
    const deleteSpacePayload = JSON.parse(deleteSpaceRpc.result.content[0]?.text ?? '{}') as {
      ok: boolean;
      deletedPages: number;
      deletedAttachments: number;
    };
    assert.equal(deleteSpacePayload.ok, true);
    assert.equal(deleteSpacePayload.deletedPages, 2);
    assert.equal(deleteSpacePayload.deletedAttachments, 1);
    assert.deepEqual(deletedR2Keys, ['docs/arch/diagram.png']);

    const remainingSpace = sqlite
      .prepare('SELECT id FROM doc_spaces WHERE id = ?')
      .get(createdSpacePayload.space.id);
    assert.equal(remainingSpace, undefined);

    const auditActions = sqlite
      .prepare('SELECT action FROM audit_logs WHERE target_id = ? ORDER BY created_at ASC')
      .all(createdSpacePayload.space.id) as Array<{ action: string }>;
    const actionList = auditActions.map((row) => row.action);
    assert.ok(actionList.includes('docs.space.create'));
    assert.ok(actionList.includes('docs.space.member.upsert'));
    assert.ok(actionList.includes('docs.space.member.remove'));
    assert.ok(actionList.includes('docs.space.update'));
    assert.ok(actionList.includes('docs.space.delete'));
  });
});
