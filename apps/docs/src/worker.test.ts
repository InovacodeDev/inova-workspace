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

function createMemoryBucket() {
  const objects = new Map<string, { data: Uint8Array; contentType: string }>();

  const bucket = {
    async put(
      key: string,
      value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null,
      options?: R2PutOptions,
    ) {
      let bytes: Uint8Array = new Uint8Array(0);
      if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else if (ArrayBuffer.isView(value)) {
        const viewCopy = new Uint8Array(value.byteLength);
        viewCopy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
        bytes = viewCopy;
      } else if (typeof value === 'string') {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof Blob) {
        bytes = new Uint8Array(await value.arrayBuffer());
      }
      const meta = options?.httpMetadata;
      const contentType =
        meta && !(meta instanceof Headers) && meta.contentType
          ? meta.contentType
          : 'application/octet-stream';
      objects.set(key, { data: bytes, contentType });
      return null;
    },
    get(key: string) {
      const entry = objects.get(key);
      if (!entry) return Promise.resolve(null);
      const copy = new Uint8Array(new ArrayBuffer(entry.data.byteLength));
      copy.set(entry.data);
      const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
        start(controller) {
          controller.enqueue(copy);
          controller.close();
        },
      });
      return Promise.resolve({
        key,
        body,
        size: copy.byteLength,
        httpMetadata: { contentType: entry.contentType },
      } as unknown as R2ObjectBody);
    },
    delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        objects.delete(k);
      }
      return Promise.resolve();
    },
  };

  return {
    bucket: bucket as unknown as R2Bucket,
    objects,
  };
}

type DocsTestEnv = Env & {
  CF_ACCESS_AUD?: string;
  LOCAL_DEV_AUTH?: string;
  LOCAL_DEV_USER_EMAIL?: string;
};

function createMockEnv(
  d1: D1Database,
  bucket: R2Bucket,
  overrides: Partial<DocsTestEnv> = {},
): DocsTestEnv {
  return {
    DB: d1,
    BUCKET: bucket,
    ASSETS: {
      fetch: () => Promise.resolve(new Response('ok')),
    } as unknown as Fetcher,
    APP_URL: 'https://atlas.inovacode.dev',
    ALLOWED_EMAIL_DOMAIN: 'inovacode.dev',
    CF_TEAM_DOMAIN: 'https://inovacode-dev.cloudflareaccess.com',
    ...overrides,
  };
}

async function createJwtTestHarness() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'docs-test-key';
  jwk.alg = 'RS256';
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const testApp = createApp({ jwks });

  async function signToken(email: string): Promise<string> {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: 'RS256', kid: 'docs-test-key' })
      .setIssuer('https://inovacode-dev.cloudflareaccess.com')
      .setAudience('docs-aud-test')
      .setSubject(`sub-${email}`)
      .setExpirationTime('10m')
      .sign(privateKey);
  }

  return { testApp, signToken };
}

void describe('inovadocs worker routes', async () => {
  await it('returns public health payload on GET /api/v1/health', async () => {
    const { d1 } = createSqliteD1();
    const { bucket } = createMemoryBucket();
    const response = await app.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/health'),
      createMockEnv(d1, bucket),
    );
    assert.equal(response.status, 200);
    const body = await response.json<{ ok: boolean; app: string }>();
    assert.deepEqual(body, { ok: true, app: 'inovadocs' });
  });

  await it('enforces Access auth, blocks disabled users, and enforces docs feature flag', async () => {
    const { d1, sqlite } = createSqliteD1();
    const { bucket } = createMemoryBucket();
    const { testApp, signToken } = await createJwtTestHarness();
    const env = createMockEnv(d1, bucket, { CF_ACCESS_AUD: 'docs-aud-test' });

    const unauthRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/spaces'),
      env,
    );
    assert.equal(unauthRes.status, 401);

    const adminToken = await signToken('admin@inovacode.dev');
    const meRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': adminToken },
      }),
      env,
    );
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json<{
      user: { id: string; role: string };
      enabledFeatures: string[];
    }>();
    assert.equal(meBody.user.role, 'admin');
    assert.ok(meBody.enabledFeatures.includes('docs'));

    const memberToken = await signToken('maria@inovacode.dev');
    const memberMeRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': memberToken },
      }),
      env,
    );
    assert.equal(memberMeRes.status, 200);
    const memberMeBody = await memberMeRes.json<{ user: { id: string } }>();

    sqlite
      .prepare(
        'INSERT INTO user_app_access (id, user_id, feature_key, enabled, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('ov-docs-deny', memberMeBody.user.id, 'docs', 0, Date.now());

    const featureBlockedRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/spaces', {
        headers: { 'cf-access-jwt-assertion': memberToken },
      }),
      env,
    );
    assert.equal(featureBlockedRes.status, 403);
    const blockedBody = await featureBlockedRes.json<{ code: string }>();
    assert.equal(blockedBody.code, 'feature_disabled');

    sqlite
      .prepare('UPDATE users SET status = ? WHERE id = ?')
      .run('disabled', memberMeBody.user.id);
    const disabledRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': memberToken },
      }),
      env,
    );
    assert.equal(disabledRes.status, 403);

    const auditRow = sqlite
      .prepare(
        'SELECT action, status FROM audit_logs WHERE actor_user_id = ? ORDER BY created_at DESC LIMIT 1',
      )
      .get(memberMeBody.user.id) as { action: string; status: string } | undefined;
    assert.equal(auditRow?.action, 'docs.auth.denied');
    assert.equal(auditRow?.status, 'failure');
  });

  await it('manages spaces, restricted permissions, hierarchical pages, cycles, revisions, locks, comments, stars, trash, and R2 attachments', async () => {
    const { d1 } = createSqliteD1();
    const { bucket, objects } = createMemoryBucket();
    const { testApp, signToken } = await createJwtTestHarness();
    const env = createMockEnv(d1, bucket, { CF_ACCESS_AUD: 'docs-aud-test' });

    const adminToken = await signToken('admin@inovacode.dev');
    const editorToken = await signToken('joao@inovacode.dev');
    const outsiderToken = await signToken('ana@inovacode.dev');

    const adminHeaders = {
      'cf-access-jwt-assertion': adminToken,
      'content-type': 'application/json',
    };
    const editorHeaders = {
      'cf-access-jwt-assertion': editorToken,
      'content-type': 'application/json',
    };

    const adminMe = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/me', { headers: adminHeaders }),
      env,
    );
    assert.equal(adminMe.status, 200);

    const editorMeRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/me', { headers: editorHeaders }),
      env,
    );
    const editorMe = await editorMeRes.json<{ user: { id: string } }>();

    const outsiderMeRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/me', {
        headers: { 'cf-access-jwt-assertion': outsiderToken },
      }),
      env,
    );
    assert.equal(outsiderMeRes.status, 200);

    const createSpaceRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/spaces', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          key: 'ENG',
          name: 'Engenharia',
          description: 'Documentação técnica privada',
          visibility: 'restricted',
          tone: 'primary',
        }),
      }),
      env,
    );
    assert.equal(createSpaceRes.status, 201);
    const createdSpace = await createSpaceRes.json<{
      space: { id: string; key: string };
      homePageId: string;
    }>();
    assert.equal(createdSpace.space.key, 'ENG');

    const dupSpaceRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/spaces', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ key: 'ENG', name: 'Duplicado' }),
      }),
      env,
    );
    assert.equal(dupSpaceRes.status, 409);

    const deniedSpacePages = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/spaces/${createdSpace.space.id}/pages`, {
        headers: { 'cf-access-jwt-assertion': outsiderToken },
      }),
      env,
    );
    assert.equal(deniedSpacePages.status, 403);

    const addMemberRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/spaces/${createdSpace.space.id}/members`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ userId: editorMe.user.id, role: 'editor' }),
      }),
      env,
    );
    assert.equal(addMemberRes.status, 200);

    const parentPageRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/spaces/${createdSpace.space.id}/pages`, {
        method: 'POST',
        headers: editorHeaders,
        body: JSON.stringify({
          parentId: createdSpace.homePageId,
          templateKey: 'adr',
          title: 'ADR-002: D1 Compartilhado',
          labels: ['arquitetura', 'd1'],
        }),
      }),
      env,
    );
    assert.equal(parentPageRes.status, 201);
    const parentPage = await parentPageRes.json<{
      page: { id: string; version: number; labels: string[] };
    }>();
    assert.equal(parentPage.page.version, 1);
    assert.ok(parentPage.page.labels.includes('d1'));

    const childPageRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/spaces/${createdSpace.space.id}/pages`, {
        method: 'POST',
        headers: editorHeaders,
        body: JSON.stringify({
          parentId: parentPage.page.id,
          title: 'Detalhes de Migração',
          contentMarkdown: '## Passos\n\nConteúdo v1',
        }),
      }),
      env,
    );
    assert.equal(childPageRes.status, 201);
    const childPage = await childPageRes.json<{ page: { id: string } }>();

    const cycleRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${parentPage.page.id}`, {
        method: 'PATCH',
        headers: editorHeaders,
        body: JSON.stringify({ parentId: childPage.page.id }),
      }),
      env,
    );
    assert.equal(cycleRes.status, 400);

    const updateRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${childPage.page.id}`, {
        method: 'PATCH',
        headers: editorHeaders,
        body: JSON.stringify({
          title: 'Detalhes de Migração Atualizados',
          contentMarkdown: '## Passos\n\nConteúdo v2 revisado',
          changeSummary: 'Revisão técnica v2',
        }),
      }),
      env,
    );
    assert.equal(updateRes.status, 200);
    const updated = await updateRes.json<{ page: { version: number } }>();
    assert.equal(updated.page.version, 2);

    const restoreRevRes = await testApp.fetch(
      new Request(
        `https://atlas.inovacode.dev/api/v1/pages/${childPage.page.id}/revisions/1/restore`,
        {
          method: 'POST',
          headers: editorHeaders,
        },
      ),
      env,
    );
    assert.equal(restoreRevRes.status, 200);
    const restoredRev = await restoreRevRes.json<{ version: number }>();
    assert.equal(restoredRev.version, 3);

    const lockRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${createdSpace.homePageId}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ isLocked: true }),
      }),
      env,
    );
    assert.equal(lockRes.status, 200);

    const lockedEditRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${createdSpace.homePageId}`, {
        method: 'PATCH',
        headers: editorHeaders,
        body: JSON.stringify({ title: 'Tentativa bloqueada' }),
      }),
      env,
    );
    assert.equal(lockedEditRes.status, 403);

    const starRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${childPage.page.id}/star`, {
        method: 'POST',
        headers: editorHeaders,
      }),
      env,
    );
    assert.equal(starRes.status, 200);
    const starBody = await starRes.json<{ starred: boolean }>();
    assert.equal(starBody.starred, true);

    const commentRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${childPage.page.id}/comments`, {
        method: 'POST',
        headers: editorHeaders,
        body: JSON.stringify({ body: 'Validar rollback antes do deploy.', anchorText: 'Passos' }),
      }),
      env,
    );
    assert.equal(commentRes.status, 201);
    const createdComment = await commentRes.json<{ comment: { id: string; resolved: boolean } }>();
    assert.equal(createdComment.comment.resolved, false);

    const resolveCommentRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/comments/${createdComment.comment.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ resolved: true }),
      }),
      env,
    );
    assert.equal(resolveCommentRes.status, 200);

    const formData = new FormData();
    formData.append(
      'file',
      new File(['conteudo-diagrama'], 'diagrama.txt', { type: 'text/plain' }),
    );
    const uploadRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${childPage.page.id}/attachments`, {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': editorToken },
        body: formData,
      }),
      env,
    );
    assert.equal(uploadRes.status, 201);
    const uploaded = await uploadRes.json<{ attachment: { id: string; filename: string } }>();
    assert.equal(uploaded.attachment.filename, 'diagrama.txt');
    assert.equal(objects.size, 1);

    const downloadRes = await testApp.fetch(
      new Request(
        `https://atlas.inovacode.dev/api/v1/attachments/${uploaded.attachment.id}/download`,
        {
          headers: { 'cf-access-jwt-assertion': editorToken },
        },
      ),
      env,
    );
    assert.equal(downloadRes.status, 200);
    assert.equal(await downloadRes.text(), 'conteudo-diagrama');

    const searchRes = await testApp.fetch(
      new Request('https://atlas.inovacode.dev/api/v1/search?q=Compartilhado', {
        headers: editorHeaders,
      }),
      env,
    );
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json<{ results: Array<{ id: string }> }>();
    assert.ok(searchBody.results.some((item) => item.id === parentPage.page.id));

    const directDeleteBeforeTrash = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${childPage.page.id}`, {
        method: 'DELETE',
        headers: editorHeaders,
      }),
      env,
    );
    assert.equal(directDeleteBeforeTrash.status, 400);

    const trashRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${childPage.page.id}/trash`, {
        method: 'POST',
        headers: editorHeaders,
      }),
      env,
    );
    assert.equal(trashRes.status, 200);

    const deletePermanentRes = await testApp.fetch(
      new Request(`https://atlas.inovacode.dev/api/v1/pages/${childPage.page.id}`, {
        method: 'DELETE',
        headers: editorHeaders,
      }),
      env,
    );
    assert.equal(deletePermanentRes.status, 200);
    assert.equal(objects.size, 0);
  });
});
