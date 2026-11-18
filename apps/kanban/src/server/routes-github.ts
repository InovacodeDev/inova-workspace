import { and, asc, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  createDb,
  githubConnections,
  githubIssueLinks,
  githubProjectRepos,
  kanbanIssues,
  normalizeRepoFullName,
  recordAuditLog,
} from '@inovamail/db';
import { resolveProjectAccess } from './access.ts';
import { getRequestAuditContext } from './authMiddleware.ts';
import {
  applyAutoStatusFromGithub,
  createFlowIssueFromGithubLink,
  fetchGithubItemsFromApi,
  loadLinkedIssueSummaryMap,
  serializeGithubLink,
  upsertGithubLinkRecord,
} from './githubService.ts';
import type { HonoAppContext } from './types.ts';

const repoLinkSchema = z.object({
  repoFullName: z.string().trim().min(3).max(180),
  connectionId: z.string().trim().min(1).nullable().optional(),
  defaultBranch: z.string().trim().min(1).max(80).default('main'),
  autoLinkByKey: z.boolean().default(true),
  autoMoveStatus: z.boolean().default(true),
});

const createLinkSchema = z.object({
  repoFullName: z.string().trim().min(3).max(180),
  kind: z.enum(['issue', 'pull_request']),
  number: z.number().int().min(1),
  title: z.string().trim().min(1).max(300),
  state: z.enum(['open', 'closed', 'merged']).optional(),
  htmlUrl: z.string().trim().url().optional(),
  authorLogin: z.string().trim().max(80).optional(),
  branchName: z.string().trim().max(160).nullable().optional(),
  issueId: z.string().trim().min(1).nullable().optional(),
  issueKey: z.string().trim().min(1).nullable().optional(),
});

const patchLinkSchema = z.object({
  issueId: z.string().trim().min(1).nullable().optional(),
  issueKey: z.string().trim().min(1).nullable().optional(),
  state: z.enum(['open', 'closed', 'merged']).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  branchName: z.string().trim().max(160).nullable().optional(),
});

const createIssueFromLinkSchema = z.object({
  type: z.enum(['epic', 'story', 'task', 'bug', 'subtask']).optional(),
  priority: z.enum(['lowest', 'low', 'medium', 'high', 'critical']).optional(),
});

const syncPayloadSchema = z.object({
  items: z.array(createLinkSchema).max(100).optional(),
});

export function createGithubRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/projects/:projectId/github', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');

    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }

    const [repos, links, activeConnections] = await Promise.all([
      db
        .select()
        .from(githubProjectRepos)
        .where(eq(githubProjectRepos.projectId, projectId))
        .orderBy(asc(githubProjectRepos.repoFullName))
        .all(),
      db
        .select()
        .from(githubIssueLinks)
        .where(eq(githubIssueLinks.projectId, projectId))
        .orderBy(desc(githubIssueLinks.updatedAt))
        .all(),
      db
        .select({
          id: githubConnections.id,
          name: githubConnections.name,
          ownerLogin: githubConnections.ownerLogin,
          status: githubConnections.status,
        })
        .from(githubConnections)
        .where(eq(githubConnections.status, 'active'))
        .all(),
    ]);

    const issueIds = links.map((l) => l.issueId).filter((id): id is string => Boolean(id));
    const issueMap = await loadLinkedIssueSummaryMap(db, issueIds);

    return c.json({
      repos: repos.map((repo) => ({
        id: repo.id,
        projectId: repo.projectId,
        connectionId: repo.connectionId,
        repoFullName: repo.repoFullName,
        repoUrl: repo.repoUrl,
        defaultBranch: repo.defaultBranch,
        autoLinkByKey: repo.autoLinkByKey,
        autoMoveStatus: repo.autoMoveStatus,
        lastSyncedAt: repo.lastSyncedAt ? repo.lastSyncedAt.toISOString() : null,
        createdAt: repo.createdAt.toISOString(),
      })),
      connections: activeConnections,
      items: links.map((row) =>
        serializeGithubLink(row, row.issueId ? (issueMap.get(row.issueId) ?? null) : null),
      ),
    });
  });

  router.post('/projects/:projectId/github/repos', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = repoLinkSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para repositório GitHub.', issues: parsed.error.issues },
        400,
      );
    }

    const repoFullName = normalizeRepoFullName(parsed.data.repoFullName);
    if (!repoFullName) {
      return c.json(
        { error: 'Informe o repositório no formato owner/repositorio ou URL GitHub.' },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');
    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canEdit) {
      return c.json({ error: 'Sem permissão para vincular repositórios neste projeto.' }, 403);
    }

    let connectionId = parsed.data.connectionId ?? null;
    if (!connectionId) {
      const firstActive = await db
        .select({ id: githubConnections.id })
        .from(githubConnections)
        .where(eq(githubConnections.status, 'active'))
        .limit(1)
        .get();
      connectionId = firstActive?.id ?? null;
    }

    const now = new Date();
    const repoId = crypto.randomUUID();
    const repoUrl = `https://github.com/${repoFullName}`;

    await db
      .insert(githubProjectRepos)
      .values({
        id: repoId,
        projectId,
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
      .where(
        and(
          eq(githubProjectRepos.projectId, projectId),
          eq(githubProjectRepos.repoFullName, repoFullName),
        ),
      )
      .get();

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'kanban.github.repo_linked',
      targetType: 'github_project_repo',
      targetId: saved?.id ?? repoId,
      status: 'success',
      metadata: { projectId, repoFullName },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json(
      {
        repo: {
          id: saved?.id ?? repoId,
          projectId,
          connectionId,
          repoFullName,
          repoUrl,
          defaultBranch: parsed.data.defaultBranch,
          autoLinkByKey: parsed.data.autoLinkByKey,
          autoMoveStatus: parsed.data.autoMoveStatus,
          lastSyncedAt: saved?.lastSyncedAt ? saved.lastSyncedAt.toISOString() : null,
          createdAt: (saved?.createdAt ?? now).toISOString(),
        },
      },
      201,
    );
  });

  router.delete('/projects/:projectId/github/repos/:repoId', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');
    const repoId = c.req.param('repoId');

    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canEdit) {
      return c.json({ error: 'Sem permissão para remover vínculo de repositório.' }, 403);
    }

    const existing = await db
      .select()
      .from(githubProjectRepos)
      .where(and(eq(githubProjectRepos.id, repoId), eq(githubProjectRepos.projectId, projectId)))
      .get();
    if (!existing) {
      return c.json({ error: 'Repositório vinculado não encontrado.' }, 404);
    }

    await db.delete(githubProjectRepos).where(eq(githubProjectRepos.id, repoId));
    return c.json({ ok: true });
  });

  router.post('/projects/:projectId/github/links', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createLinkSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para item do GitHub.', issues: parsed.error.issues },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');
    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canEdit) {
      return c.json({ error: 'Sem permissão para vincular itens GitHub neste projeto.' }, 403);
    }

    try {
      const outcome = await upsertGithubLinkRecord({
        db,
        project: access.project,
        actorUser: currentUser,
        input: parsed.data,
      });
      return c.json(outcome, 201);
    } catch (err: unknown) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Erro ao vincular item GitHub.' },
        400,
      );
    }
  });

  router.patch('/github/links/:linkId', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchLinkSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const linkId = c.req.param('linkId');

    const link = await db
      .select()
      .from(githubIssueLinks)
      .where(eq(githubIssueLinks.id, linkId))
      .get();
    if (!link) {
      return c.json({ error: 'Vínculo GitHub não encontrado.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      link.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para editar vínculo GitHub.' }, 403);
    }

    let nextIssueId = link.issueId;
    let targetIssue: typeof kanbanIssues.$inferSelect | undefined;

    if (parsed.data.issueId !== undefined) {
      if (parsed.data.issueId === null) {
        nextIssueId = null;
      } else {
        targetIssue = await db
          .select()
          .from(kanbanIssues)
          .where(
            and(
              eq(kanbanIssues.id, parsed.data.issueId),
              eq(kanbanIssues.projectId, link.projectId),
            ),
          )
          .get();
        if (!targetIssue) {
          return c.json({ error: 'Tarefa informada não pertence a este projeto.' }, 400);
        }
        nextIssueId = targetIssue.id;
      }
    } else if (parsed.data.issueKey !== undefined) {
      if (parsed.data.issueKey === null) {
        nextIssueId = null;
      } else {
        targetIssue = await db
          .select()
          .from(kanbanIssues)
          .where(
            and(
              eq(kanbanIssues.issueKey, parsed.data.issueKey.trim().toUpperCase()),
              eq(kanbanIssues.projectId, link.projectId),
            ),
          )
          .get();
        if (!targetIssue) {
          return c.json({ error: 'Tarefa informada não encontrada neste projeto.' }, 404);
        }
        nextIssueId = targetIssue.id;
      }
    } else if (nextIssueId) {
      targetIssue = await db
        .select()
        .from(kanbanIssues)
        .where(eq(kanbanIssues.id, nextIssueId))
        .get();
    }

    const now = new Date();
    const nextState = parsed.data.state ?? link.state;
    await db
      .update(githubIssueLinks)
      .set({
        issueId: nextIssueId,
        state: nextState,
        title: parsed.data.title ?? link.title,
        branchName: parsed.data.branchName !== undefined ? parsed.data.branchName : link.branchName,
        updatedAt: now,
      })
      .where(eq(githubIssueLinks.id, linkId));

    const repoConfig = await db
      .select()
      .from(githubProjectRepos)
      .where(
        and(
          eq(githubProjectRepos.projectId, link.projectId),
          eq(githubProjectRepos.repoFullName, link.repoFullName),
        ),
      )
      .get();

    let statusUpdated = null;
    if (targetIssue && (repoConfig ? repoConfig.autoMoveStatus : true)) {
      statusUpdated = await applyAutoStatusFromGithub({
        db,
        issue: targetIssue,
        kind: link.kind,
        state: nextState,
        repoFullName: link.repoFullName,
        number: link.number,
        actorId: currentUser.id,
      });
    }

    const updated = await db
      .select()
      .from(githubIssueLinks)
      .where(eq(githubIssueLinks.id, linkId))
      .get();
    const issueMap = await loadLinkedIssueSummaryMap(db, nextIssueId ? [nextIssueId] : []);

    return c.json({
      item: serializeGithubLink(
        updated ?? link,
        nextIssueId ? (issueMap.get(nextIssueId) ?? null) : null,
      ),
      statusUpdated,
    });
  });

  router.post('/github/links/:linkId/create-issue', async (c) => {
    const body: unknown = await c.req.json().catch(() => ({}));
    const parsed = createIssueFromLinkSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Parâmetros inválidos.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const linkId = c.req.param('linkId');

    const link = await db
      .select()
      .from(githubIssueLinks)
      .where(eq(githubIssueLinks.id, linkId))
      .get();
    if (!link) {
      return c.json({ error: 'Item GitHub não encontrado.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      link.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para criar tarefa neste projeto.' }, 403);
    }
    if (link.issueId) {
      return c.json({ error: 'Este item do GitHub já está vinculado a uma tarefa.' }, 409);
    }

    const created = await createFlowIssueFromGithubLink({
      db,
      d1: c.env.DB,
      project: access.project,
      link,
      actorUser: currentUser,
      type: parsed.data.type,
      priority: parsed.data.priority,
      auditContext: getRequestAuditContext(c.req.raw.headers),
    });

    return c.json(created, 201);
  });

  router.delete('/github/links/:linkId', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const linkId = c.req.param('linkId');

    const link = await db
      .select()
      .from(githubIssueLinks)
      .where(eq(githubIssueLinks.id, linkId))
      .get();
    if (!link) {
      return c.json({ error: 'Vínculo GitHub não encontrado.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      link.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para remover vínculo GitHub.' }, 403);
    }

    await db.delete(githubIssueLinks).where(eq(githubIssueLinks.id, linkId));
    return c.json({ ok: true });
  });

  router.post('/projects/:projectId/github/sync', async (c) => {
    const body: unknown = await c.req.json().catch(() => ({}));
    const parsed = syncPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Payload inválido para sincronização.', issues: parsed.error.issues },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');
    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canEdit) {
      return c.json({ error: 'Sem permissão para sincronizar itens GitHub.' }, 403);
    }

    let itemsToSync = parsed.data.items ?? [];
    if (itemsToSync.length === 0) {
      const repos = await db
        .select()
        .from(githubProjectRepos)
        .where(eq(githubProjectRepos.projectId, projectId))
        .all();
      const connections = await db
        .select()
        .from(githubConnections)
        .where(eq(githubConnections.status, 'active'))
        .all();
      const connMap = new Map(connections.map((conn) => [conn.id, conn]));
      const fallbackConn = connections[0];

      const fetched: typeof itemsToSync = [];
      for (const repo of repos) {
        const conn = repo.connectionId ? connMap.get(repo.connectionId) : fallbackConn;
        if (!conn) continue;
        try {
          const remoteItems = await fetchGithubItemsFromApi({
            connection: conn,
            repoFullName: repo.repoFullName,
          });
          fetched.push(...remoteItems);
          await db
            .update(githubProjectRepos)
            .set({ lastSyncedAt: new Date() })
            .where(eq(githubProjectRepos.id, repo.id));
        } catch (err: unknown) {
          return c.json(
            {
              error:
                err instanceof Error ? err.message : `Erro ao sincronizar ${repo.repoFullName}.`,
            },
            502,
          );
        }
      }
      itemsToSync = fetched;
    }

    let syncedCount = 0;
    let autoLinkedCount = 0;
    const syncedItems = [];

    for (const itemInput of itemsToSync) {
      const outcome = await upsertGithubLinkRecord({
        db,
        project: access.project,
        actorUser: currentUser,
        input: itemInput,
      });
      syncedCount += 1;
      if (outcome.autoLinked) {
        autoLinkedCount += 1;
      }
      syncedItems.push(outcome.item);
    }

    return c.json({
      syncedCount,
      autoLinkedCount,
      items: syncedItems,
    });
  });

  return router;
}
