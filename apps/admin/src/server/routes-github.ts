import { asc, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  createDb,
  githubConnections,
  githubProjectRepos,
  kanbanProjects,
  maskGithubToken,
  normalizeRepoFullName,
  recordAuditLog,
} from '@inovamail/db';
import { getRequestAuditContext } from './authMiddleware.ts';
import type { HonoAppContext } from './types.ts';

const createConnectionSchema = z.object({
  name: z.string().trim().min(1).max(100),
  ownerLogin: z.string().trim().min(1).max(80),
  accessToken: z.string().trim().min(6).max(500),
  apiBaseUrl: z.string().trim().url().max(240).optional(),
  webhookSecret: z.string().trim().max(240).nullable().optional(),
});

const patchConnectionSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  ownerLogin: z.string().trim().min(1).max(80).optional(),
  accessToken: z.string().trim().min(6).max(500).optional(),
  apiBaseUrl: z.string().trim().url().max(240).optional(),
  webhookSecret: z.string().trim().max(240).nullable().optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

const linkRepoSchema = z.object({
  projectId: z.string().trim().min(1),
  connectionId: z.string().trim().min(1).nullable().optional(),
  repoFullName: z.string().trim().min(3).max(180),
  defaultBranch: z.string().trim().min(1).max(80).default('main'),
  autoLinkByKey: z.boolean().default(true),
  autoMoveStatus: z.boolean().default(true),
});

function serializeConnection(row: typeof githubConnections.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    ownerLogin: row.ownerLogin,
    apiBaseUrl: row.apiBaseUrl,
    tokenMask: row.tokenMask,
    hasWebhookSecret: Boolean(row.webhookSecret),
    status: row.status,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createGithubAdminRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/github-connections', async (c) => {
    const db = createDb(c.env.DB);
    const [connections, repos, projects] = await Promise.all([
      db.select().from(githubConnections).orderBy(desc(githubConnections.createdAt)).all(),
      db.select().from(githubProjectRepos).orderBy(asc(githubProjectRepos.repoFullName)).all(),
      db
        .select({
          id: kanbanProjects.id,
          key: kanbanProjects.key,
          name: kanbanProjects.name,
        })
        .from(kanbanProjects)
        .orderBy(asc(kanbanProjects.name))
        .all(),
    ]);

    const projectMap = new Map(projects.map((p) => [p.id, p]));

    return c.json({
      connections: connections.map(serializeConnection),
      projectRepos: repos.map((repo) => {
        const proj = projectMap.get(repo.projectId);
        return {
          id: repo.id,
          projectId: repo.projectId,
          projectKey: proj?.key ?? '',
          projectName: proj?.name ?? '',
          connectionId: repo.connectionId,
          repoFullName: repo.repoFullName,
          repoUrl: repo.repoUrl,
          defaultBranch: repo.defaultBranch,
          autoLinkByKey: repo.autoLinkByKey,
          autoMoveStatus: repo.autoMoveStatus,
          lastSyncedAt: repo.lastSyncedAt ? repo.lastSyncedAt.toISOString() : null,
          createdAt: repo.createdAt.toISOString(),
        };
      }),
      projects,
    });
  });

  router.post('/github-connections', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createConnectionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para conexão GitHub.', issues: parsed.error.issues },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const adminUser = c.get('adminUser');
    const now = new Date();
    const id = crypto.randomUUID();
    const tokenMask = maskGithubToken(parsed.data.accessToken);
    const apiBaseUrl = (parsed.data.apiBaseUrl ?? 'https://api.github.com').replace(/\/+$/, '');
    const webhookSecret = parsed.data.webhookSecret?.trim() || null;

    await db.insert(githubConnections).values({
      id,
      name: parsed.data.name,
      ownerLogin: parsed.data.ownerLogin,
      apiBaseUrl,
      accessToken: parsed.data.accessToken,
      tokenMask,
      webhookSecret,
      status: 'active',
      lastSyncedAt: null,
      createdBy: adminUser.id,
      createdAt: now,
      updatedAt: now,
    });

    const saved = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.id, id))
      .get();

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'github.connection.create',
      targetType: 'github_connection',
      targetId: id,
      status: 'success',
      metadata: {
        name: parsed.data.name,
        ownerLogin: parsed.data.ownerLogin,
        maskedKey: tokenMask,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    if (!saved) {
      return c.json({ error: 'Falha ao carregar conexão criada.' }, 500);
    }

    return c.json({ connection: serializeConnection(saved) }, 201);
  });

  router.patch('/github-connections/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchConnectionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const id = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.id, id))
      .get();
    if (!existing) {
      return c.json({ error: 'Conexão GitHub não encontrada.' }, 404);
    }

    const updates: Partial<typeof githubConnections.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.name !== undefined) updates.name = parsed.data.name;
    if (parsed.data.ownerLogin !== undefined) updates.ownerLogin = parsed.data.ownerLogin;
    if (parsed.data.apiBaseUrl !== undefined) {
      updates.apiBaseUrl = parsed.data.apiBaseUrl.replace(/\/+$/, '');
    }
    if (parsed.data.status !== undefined) updates.status = parsed.data.status;
    if (parsed.data.webhookSecret !== undefined) {
      updates.webhookSecret = parsed.data.webhookSecret?.trim() || null;
    }
    if (parsed.data.accessToken !== undefined) {
      updates.accessToken = parsed.data.accessToken;
      updates.tokenMask = maskGithubToken(parsed.data.accessToken);
    }

    await db.update(githubConnections).set(updates).where(eq(githubConnections.id, id));
    const updated = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.id, id))
      .get();

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'github.connection.update',
      targetType: 'github_connection',
      targetId: id,
      status: 'success',
      metadata: {
        name: updated?.name ?? existing.name,
        status: updated?.status ?? existing.status,
        maskedKey: updated?.tokenMask ?? existing.tokenMask,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true, connection: serializeConnection(updated ?? existing) });
  });

  router.delete('/github-connections/:id', async (c) => {
    const id = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.id, id))
      .get();
    if (!existing) {
      return c.json({ error: 'Conexão GitHub não encontrada.' }, 404);
    }

    await db.delete(githubConnections).where(eq(githubConnections.id, id));

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'github.connection.delete',
      targetType: 'github_connection',
      targetId: id,
      status: 'success',
      metadata: {
        name: existing.name,
        ownerLogin: existing.ownerLogin,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  router.post('/github-project-repos', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = linkRepoSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para vincular repositório.', issues: parsed.error.issues },
        400,
      );
    }

    const repoFullName = normalizeRepoFullName(parsed.data.repoFullName);
    if (!repoFullName) {
      return c.json(
        { error: 'Informe o repositório no formato owner/repositorio ou URL GitHub válida.' },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const adminUser = c.get('adminUser');
    const project = await db
      .select({ id: kanbanProjects.id, key: kanbanProjects.key, name: kanbanProjects.name })
      .from(kanbanProjects)
      .where(eq(kanbanProjects.id, parsed.data.projectId))
      .get();
    if (!project) {
      return c.json({ error: 'Projeto do InovaFlow não encontrado.' }, 404);
    }

    let connectionId = parsed.data.connectionId ?? null;
    if (connectionId) {
      const conn = await db
        .select({ id: githubConnections.id })
        .from(githubConnections)
        .where(eq(githubConnections.id, connectionId))
        .get();
      if (!conn) {
        return c.json({ error: 'Conexão GitHub informada não encontrada.' }, 404);
      }
    } else {
      const firstActive = await db
        .select({ id: githubConnections.id })
        .from(githubConnections)
        .where(eq(githubConnections.status, 'active'))
        .limit(1)
        .get();
      connectionId = firstActive?.id ?? null;
    }

    const now = new Date();
    const id = crypto.randomUUID();
    const repoUrl = `https://github.com/${repoFullName}`;

    await db
      .insert(githubProjectRepos)
      .values({
        id,
        projectId: project.id,
        connectionId,
        repoFullName,
        repoUrl,
        defaultBranch: parsed.data.defaultBranch,
        autoLinkByKey: parsed.data.autoLinkByKey,
        autoMoveStatus: parsed.data.autoMoveStatus,
        lastSyncedAt: null,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [githubProjectRepos.projectId, githubProjectRepos.repoFullName],
        set: {
          connectionId,
          defaultBranch: parsed.data.defaultBranch,
          autoLinkByKey: parsed.data.autoLinkByKey,
          autoMoveStatus: parsed.data.autoMoveStatus,
        },
      });

    const saved = await db
      .select()
      .from(githubProjectRepos)
      .where(eq(githubProjectRepos.repoFullName, repoFullName))
      .all();
    const matched = saved.find((r) => r.projectId === project.id);

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'github.repo.link',
      targetType: 'github_project_repo',
      targetId: matched?.id ?? id,
      status: 'success',
      metadata: {
        projectId: project.id,
        projectKey: project.key,
        repoFullName,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json(
      {
        repo: {
          id: matched?.id ?? id,
          projectId: project.id,
          projectKey: project.key,
          projectName: project.name,
          connectionId,
          repoFullName,
          repoUrl,
          defaultBranch: parsed.data.defaultBranch,
          autoLinkByKey: parsed.data.autoLinkByKey,
          autoMoveStatus: parsed.data.autoMoveStatus,
          lastSyncedAt: matched?.lastSyncedAt ? matched.lastSyncedAt.toISOString() : null,
          createdAt: (matched?.createdAt ?? now).toISOString(),
        },
      },
      201,
    );
  });

  router.delete('/github-project-repos/:id', async (c) => {
    const id = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(githubProjectRepos)
      .where(eq(githubProjectRepos.id, id))
      .get();
    if (!existing) {
      return c.json({ error: 'Vínculo de repositório não encontrado.' }, 404);
    }

    await db.delete(githubProjectRepos).where(eq(githubProjectRepos.id, id));

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'github.repo.unlink',
      targetType: 'github_project_repo',
      targetId: id,
      status: 'success',
      metadata: {
        projectId: existing.projectId,
        repoFullName: existing.repoFullName,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  return router;
}
