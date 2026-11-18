import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SQLInputValue } from 'node:sqlite';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { createDb, userAppAccess, users } from '@inovamail/db';
import { ensureProvisionedUser, getRequestAuditContext } from './server/provisioning.ts';
import type { WorkerEnv } from './server/types.ts';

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

function createTestEnv(db: D1Database): WorkerEnv {
  return {
    DB: db,
    APP_URL: 'https://mail.inovacode.dev',
    ALLOWED_EMAIL_DOMAIN: 'inovacode.dev',
    CF_TEAM_DOMAIN: 'https://inovacode-dev.cloudflareaccess.com',
  } as unknown as WorkerEnv;
}

void describe('ensureProvisionedUser', async () => {
  await it('provisions the first user on an empty users table as admin', async () => {
    const { d1 } = createMigratedSqliteD1();
    const env = createTestEnv(d1);

    const created = await ensureProvisionedUser(env, {
      email: 'Founder@InovaCode.dev',
      subject: 'sub-1',
    });

    assert.equal(created.email, 'founder@inovacode.dev');
    assert.equal(created.role, 'admin');
    assert.equal(created.status, 'active');

    const db = createDb(d1);
    const overrides = await db
      .select()
      .from(userAppAccess)
      .where(eq(userAppAccess.userId, created.id))
      .all();
    assert.equal(overrides.length, 0);
  });

  await it('provisions subsequent new users as member when users table is non-empty', async () => {
    const { d1 } = createMigratedSqliteD1();
    const env = createTestEnv(d1);

    const first = await ensureProvisionedUser(env, {
      email: 'admin@inovacode.dev',
      subject: 'sub-1',
    });
    const second = await ensureProvisionedUser(env, {
      email: 'collaborator@inovacode.dev',
      subject: 'sub-2',
    });

    assert.equal(first.role, 'admin');
    assert.equal(second.role, 'member');
    assert.equal(second.status, 'active');
  });

  await it('preserves existing member role across logins including mixed-case email input', async () => {
    const { d1 } = createMigratedSqliteD1();
    const env = createTestEnv(d1);

    await ensureProvisionedUser(env, {
      email: 'admin@inovacode.dev',
      subject: 'sub-1',
    });
    const createdMember = await ensureProvisionedUser(env, {
      email: 'member@inovacode.dev',
      subject: 'sub-2',
    });
    assert.equal(createdMember.role, 'member');

    const reloadedMember = await ensureProvisionedUser(env, {
      email: '  Member@InovaCode.DEV ',
      subject: 'sub-2',
    });

    assert.equal(reloadedMember.id, createdMember.id);
    assert.equal(reloadedMember.role, 'member');

    const db = createDb(d1);
    const allUsers = await db.select().from(users).all();
    assert.equal(allUsers.length, 2);
  });

  await it('grants admin to at most one user when concurrent first-boot calls race', async () => {
    const { d1 } = createMigratedSqliteD1();
    const env = createTestEnv(d1);

    const [first, second] = await Promise.all([
      ensureProvisionedUser(env, { email: 'alpha@inovacode.dev', subject: 'sub-a' }),
      ensureProvisionedUser(env, { email: 'beta@inovacode.dev', subject: 'sub-b' }),
    ]);

    const roles = [first.role, second.role].sort();
    assert.deepEqual(roles, ['admin', 'member']);
  });

  await it('never reactivates a disabled user and normalizes empty x-forwarded-for', async () => {
    const { d1 } = createMigratedSqliteD1();
    const env = createTestEnv(d1);
    const created = await ensureProvisionedUser(env, {
      email: 'disabled@inovacode.dev',
      subject: 'sub-disabled',
    });

    const db = createDb(d1);
    await db.update(users).set({ status: 'disabled' }).where(eq(users.id, created.id));

    const reloaded = await ensureProvisionedUser(env, {
      email: 'disabled@inovacode.dev',
      subject: 'sub-disabled',
    });
    assert.equal(reloaded.status, 'disabled');

    const emptyCtx = getRequestAuditContext(new Headers({ 'x-forwarded-for': '   ' }));
    assert.equal(emptyCtx.ipAddress, null);
  });
});
