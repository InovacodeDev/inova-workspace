import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { createDb, kanbanIssues, kanbanSprints, recordAuditLog } from '@inovamail/db';
import { resolveProjectAccess } from './access.ts';
import { getRequestAuditContext } from './authMiddleware.ts';
import type { HonoAppContext } from './types.ts';

const createSprintSchema = z.object({
  name: z.string().trim().min(1).max(120),
  goal: z.string().trim().max(400).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
});

const startSprintSchema = z.object({
  goal: z.string().trim().max(400).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
});

const completeSprintSchema = z.object({
  rolloverSprintId: z.string().min(1).nullable().optional(),
});

export function createSprintsRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/projects/:projectId/sprints', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');

    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }

    const [sprintsList, projectIssues] = await Promise.all([
      db
        .select()
        .from(kanbanSprints)
        .where(eq(kanbanSprints.projectId, projectId))
        .orderBy(desc(kanbanSprints.createdAt))
        .all(),
      db
        .select({
          id: kanbanIssues.id,
          sprintId: kanbanIssues.sprintId,
          status: kanbanIssues.status,
          storyPoints: kanbanIssues.storyPoints,
        })
        .from(kanbanIssues)
        .where(eq(kanbanIssues.projectId, projectId))
        .all(),
    ]);

    const statsBySprint = new Map<
      string,
      { issueCount: number; doneCount: number; totalPoints: number; donePoints: number }
    >();
    for (const issue of projectIssues) {
      if (!issue.sprintId) continue;
      const stats = statsBySprint.get(issue.sprintId) ?? {
        issueCount: 0,
        doneCount: 0,
        totalPoints: 0,
        donePoints: 0,
      };
      const pts = issue.storyPoints ?? 0;
      stats.issueCount += 1;
      stats.totalPoints += pts;
      if (issue.status === 'done') {
        stats.doneCount += 1;
        stats.donePoints += pts;
      }
      statsBySprint.set(issue.sprintId, stats);
    }

    return c.json({
      sprints: sprintsList.map((sprint) => {
        const stats = statsBySprint.get(sprint.id) ?? {
          issueCount: 0,
          doneCount: 0,
          totalPoints: 0,
          donePoints: 0,
        };
        return {
          id: sprint.id,
          projectId: sprint.projectId,
          name: sprint.name,
          goal: sprint.goal,
          status: sprint.status,
          startsAt: sprint.startsAt ? sprint.startsAt.toISOString() : null,
          endsAt: sprint.endsAt ? sprint.endsAt.toISOString() : null,
          completedAt: sprint.completedAt ? sprint.completedAt.toISOString() : null,
          createdAt: sprint.createdAt.toISOString(),
          ...stats,
        };
      }),
    });
  });

  router.post('/projects/:projectId/sprints', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createSprintSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para sprint.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');

    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canEdit) {
      return c.json({ error: 'Sem permissão para criar sprint neste projeto.' }, 403);
    }

    const now = new Date();
    const sprintId = crypto.randomUUID();
    const startsAt = parsed.data.startsAt ? new Date(parsed.data.startsAt) : null;
    const endsAt = parsed.data.endsAt ? new Date(parsed.data.endsAt) : null;
    const goal = parsed.data.goal ?? '';

    await db.insert(kanbanSprints).values({
      id: sprintId,
      projectId,
      name: parsed.data.name,
      goal,
      status: 'planned',
      startsAt,
      endsAt,
      completedAt: null,
      createdAt: now,
    });

    return c.json(
      {
        sprint: {
          id: sprintId,
          projectId,
          name: parsed.data.name,
          goal,
          status: 'planned' as const,
          startsAt: startsAt ? startsAt.toISOString() : null,
          endsAt: endsAt ? endsAt.toISOString() : null,
          completedAt: null,
          createdAt: now.toISOString(),
          issueCount: 0,
          doneCount: 0,
          totalPoints: 0,
          donePoints: 0,
        },
      },
      201,
    );
  });

  router.post('/sprints/:sprintId/start', async (c) => {
    const body: unknown = await c.req.json().catch(() => ({}));
    const parsed = startSprintSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para iniciar sprint.', issues: parsed.error.issues },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const sprintId = c.req.param('sprintId');

    const sprint = await db
      .select()
      .from(kanbanSprints)
      .where(eq(kanbanSprints.id, sprintId))
      .get();
    if (!sprint) {
      return c.json({ error: 'Sprint não encontrada.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      sprint.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para iniciar sprint.' }, 403);
    }

    if (sprint.status !== 'planned') {
      return c.json({ error: 'Apenas sprints planejadas podem ser iniciadas.' }, 400);
    }

    const activeOther = await db
      .select({ id: kanbanSprints.id, name: kanbanSprints.name })
      .from(kanbanSprints)
      .where(and(eq(kanbanSprints.projectId, sprint.projectId), eq(kanbanSprints.status, 'active')))
      .get();

    if (activeOther) {
      return c.json(
        { error: `Já existe uma sprint ativa neste projeto (${activeOther.name}).` },
        409,
      );
    }

    const now = new Date();
    const startsAt = parsed.data.startsAt
      ? new Date(parsed.data.startsAt)
      : (sprint.startsAt ?? now);
    const endsAt = parsed.data.endsAt
      ? new Date(parsed.data.endsAt)
      : (sprint.endsAt ?? new Date(startsAt.getTime() + 14 * 24 * 60 * 60 * 1000));
    const goal = parsed.data.goal ?? sprint.goal;

    await db
      .update(kanbanSprints)
      .set({
        status: 'active',
        goal,
        startsAt,
        endsAt,
      })
      .where(eq(kanbanSprints.id, sprintId));

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'kanban.sprint.start',
      targetType: 'kanban_sprint',
      targetId: sprintId,
      status: 'success',
      metadata: { projectId: sprint.projectId, name: sprint.name },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  router.post('/sprints/:sprintId/complete', async (c) => {
    const body: unknown = await c.req.json().catch(() => ({}));
    const parsed = completeSprintSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para concluir sprint.', issues: parsed.error.issues },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const sprintId = c.req.param('sprintId');

    const sprint = await db
      .select()
      .from(kanbanSprints)
      .where(eq(kanbanSprints.id, sprintId))
      .get();
    if (!sprint) {
      return c.json({ error: 'Sprint não encontrada.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      sprint.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para concluir sprint.' }, 403);
    }

    if (sprint.status !== 'active') {
      return c.json({ error: 'Apenas uma sprint ativa pode ser concluída.' }, 400);
    }

    const rolloverSprintId = parsed.data.rolloverSprintId ?? null;
    if (rolloverSprintId) {
      if (rolloverSprintId === sprintId) {
        return c.json({ error: 'A sprint de destino deve ser diferente da atual.' }, 400);
      }
      const targetSprint = await db
        .select()
        .from(kanbanSprints)
        .where(eq(kanbanSprints.id, rolloverSprintId))
        .get();
      if (
        !targetSprint ||
        targetSprint.projectId !== sprint.projectId ||
        targetSprint.status === 'completed'
      ) {
        return c.json({ error: 'Sprint de destino inválida para rollover.' }, 400);
      }
    }

    const now = new Date();
    const sprintIssues = await db
      .select()
      .from(kanbanIssues)
      .where(eq(kanbanIssues.sprintId, sprintId))
      .all();

    const unfinished = sprintIssues.filter(
      (issue) => issue.status !== 'done' && issue.status !== 'cancelled',
    );

    const nowMs = now.getTime();
    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare('UPDATE kanban_sprints SET status = ?, completed_at = ? WHERE id = ?').bind(
        'completed',
        nowMs,
        sprintId,
      ),
    ];

    for (const issue of unfinished) {
      const nextStatus =
        rolloverSprintId === null && issue.status === 'todo' ? 'backlog' : issue.status;
      statements.push(
        c.env.DB.prepare(
          'UPDATE kanban_issues SET sprint_id = ?, status = ?, updated_at = ? WHERE id = ?',
        ).bind(rolloverSprintId, nextStatus, nowMs, issue.id),
      );
      statements.push(
        c.env.DB.prepare(
          'INSERT INTO kanban_issue_activities (id, issue_id, actor_id, field, from_value, to_value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          crypto.randomUUID(),
          issue.id,
          currentUser.id,
          'sprint',
          sprint.name,
          rolloverSprintId ?? 'Backlog',
          nowMs,
        ),
      );
    }

    await c.env.DB.batch(statements);

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'kanban.sprint.complete',
      targetType: 'kanban_sprint',
      targetId: sprintId,
      status: 'success',
      metadata: {
        projectId: sprint.projectId,
        rolledOverCount: unfinished.length,
        rolloverSprintId,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      ok: true,
      completedIssues: sprintIssues.length - unfinished.length,
      rolledOverIssues: unfinished.length,
    });
  });

  return router;
}
