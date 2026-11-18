import { and, asc, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  createDb,
  kanbanColumns,
  kanbanIssues,
  kanbanProjectMembers,
  kanbanProjects,
  kanbanSprints,
  recordAuditLog,
  users,
} from '@inovamail/db';
import {
  appendProjectToRestrictedConnector,
  DEFAULT_KANBAN_COLUMNS,
  resolveProjectAccess,
  serializeUserSummary,
} from './access.ts';
import { getRequestAuditContext } from './authMiddleware.ts';
import type { HonoAppContext } from './types.ts';

const projectToneSchema = z.enum(['primary', 'secondary', 'accent', 'success', 'warning']);
const boardTypeSchema = z.enum(['scrum', 'kanban']);
const memberRoleSchema = z.enum(['lead', 'member', 'viewer']);

const createProjectSchema = z.object({
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'A chave deve iniciar com letra e ter 2 a 10 caracteres.'),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(400).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  tone: projectToneSchema.optional(),
  boardType: boardTypeSchema.optional(),
});

const patchColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(60).optional(),
  wipLimit: z.number().int().min(1).max(100).nullable().optional(),
});

const patchProjectSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(400).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  tone: projectToneSchema.optional(),
  boardType: boardTypeSchema.optional(),
  columns: z.array(patchColumnSchema).max(10).optional(),
});

const upsertMemberSchema = z.object({
  userId: z.string().min(1),
  role: memberRoleSchema.default('member'),
});

export function createProjectsRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/projects', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');

    const [allProjects, allColumns, allSprints, allMembers, allIssues, workspaceUsers] =
      await Promise.all([
        db.select().from(kanbanProjects).orderBy(asc(kanbanProjects.name)).all(),
        db.select().from(kanbanColumns).orderBy(asc(kanbanColumns.position)).all(),
        db.select().from(kanbanSprints).all(),
        db
          .select({
            id: kanbanProjectMembers.id,
            projectId: kanbanProjectMembers.projectId,
            userId: kanbanProjectMembers.userId,
            role: kanbanProjectMembers.role,
            email: users.email,
            name: users.name,
            createdAt: kanbanProjectMembers.createdAt,
          })
          .from(kanbanProjectMembers)
          .innerJoin(users, eq(kanbanProjectMembers.userId, users.id))
          .all(),
        db
          .select({
            id: kanbanIssues.id,
            projectId: kanbanIssues.projectId,
            status: kanbanIssues.status,
          })
          .from(kanbanIssues)
          .all(),
        db
          .select({
            id: users.id,
            email: users.email,
            name: users.name,
            role: users.role,
            status: users.status,
          })
          .from(users)
          .where(ne(users.status, 'disabled'))
          .orderBy(asc(users.name))
          .all(),
      ]);

    const columnsByProject = new Map<string, Array<typeof kanbanColumns.$inferSelect>>();
    for (const col of allColumns) {
      const list = columnsByProject.get(col.projectId) ?? [];
      list.push(col);
      columnsByProject.set(col.projectId, list);
    }

    const activeSprintByProject = new Map<string, typeof kanbanSprints.$inferSelect>();
    for (const sprint of allSprints) {
      if (sprint.status === 'active') {
        activeSprintByProject.set(sprint.projectId, sprint);
      }
    }

    const membersByProject = new Map<string, typeof allMembers>();
    for (const member of allMembers) {
      const list = membersByProject.get(member.projectId) ?? [];
      list.push(member);
      membersByProject.set(member.projectId, list);
    }

    const issueStatsByProject = new Map<string, { total: number; open: number }>();
    for (const issue of allIssues) {
      const stats = issueStatsByProject.get(issue.projectId) ?? { total: 0, open: 0 };
      stats.total += 1;
      if (issue.status !== 'done' && issue.status !== 'cancelled') {
        stats.open += 1;
      }
      issueStatsByProject.set(issue.projectId, stats);
    }

    const aiConnector = c.get('aiConnector');
    const visibleProjects = allProjects.filter((proj) => {
      if (
        aiConnector &&
        aiConnector.projectIds.length > 0 &&
        !aiConnector.projectIds.includes(proj.id)
      ) {
        return false;
      }
      if (aiConnector?.mode === 'user' && currentUser.role !== 'admin') {
        const projectMembers = membersByProject.get(proj.id) ?? [];
        return (
          proj.leadUserId === currentUser.id ||
          projectMembers.some((m) => m.userId === currentUser.id)
        );
      }
      return true;
    });

    const projectsPayload = visibleProjects.map((proj) => {
      const projectMembers = membersByProject.get(proj.id) ?? [];
      const myMember = projectMembers.find((item) => item.userId === currentUser.id);
      const canAdmin =
        currentUser.role === 'admin' ||
        myMember?.role === 'lead' ||
        proj.leadUserId === currentUser.id;
      const canEdit = currentUser.role === 'admin' || myMember?.role !== 'viewer';
      const activeSprint = activeSprintByProject.get(proj.id) ?? null;
      const stats = issueStatsByProject.get(proj.id) ?? { total: 0, open: 0 };

      return {
        id: proj.id,
        key: proj.key,
        name: proj.name,
        description: proj.description,
        icon: proj.icon,
        tone: proj.tone,
        boardType: proj.boardType,
        issueCounter: proj.issueCounter,
        leadUserId: proj.leadUserId,
        canEdit,
        canAdmin,
        issueCount: stats.total,
        openIssueCount: stats.open,
        columns: columnsByProject.get(proj.id) ?? [],
        activeSprint: activeSprint
          ? {
              id: activeSprint.id,
              name: activeSprint.name,
              goal: activeSprint.goal,
              status: activeSprint.status,
              startsAt: activeSprint.startsAt ? activeSprint.startsAt.toISOString() : null,
              endsAt: activeSprint.endsAt ? activeSprint.endsAt.toISOString() : null,
            }
          : null,
        members: projectMembers.map((m) => ({
          id: m.id,
          userId: m.userId,
          role: m.role,
          email: m.email,
          name: m.name,
          createdAt: m.createdAt.toISOString(),
        })),
        createdAt: proj.createdAt.toISOString(),
        updatedAt: proj.updatedAt.toISOString(),
      };
    });

    return c.json({
      projects: projectsPayload,
      workspaceUsers: workspaceUsers.map(serializeUserSummary),
    });
  });

  router.post('/projects', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createProjectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para projeto.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const existing = await db
      .select({ id: kanbanProjects.id })
      .from(kanbanProjects)
      .where(eq(kanbanProjects.key, parsed.data.key))
      .get();

    if (existing) {
      return c.json({ error: 'Já existe um projeto com esta chave.' }, 409);
    }

    const now = new Date();
    const nowMs = now.getTime();
    const projectId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const icon = parsed.data.icon ?? 'Kanban';
    const tone = parsed.data.tone ?? 'primary';
    const boardType = parsed.data.boardType ?? 'scrum';
    const description = parsed.data.description ?? '';

    const columnRecords = DEFAULT_KANBAN_COLUMNS.map((col) => ({
      id: crypto.randomUUID(),
      projectId,
      statusKey: col.statusKey,
      name: col.name,
      tone: col.tone,
      wipLimit: col.wipLimit,
      position: col.position,
    }));

    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare(
        'INSERT INTO kanban_projects (id, key, name, description, icon, tone, board_type, issue_counter, lead_user_id, archived_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        projectId,
        parsed.data.key,
        parsed.data.name,
        description,
        icon,
        tone,
        boardType,
        0,
        currentUser.id,
        null,
        nowMs,
        nowMs,
      ),
      c.env.DB.prepare(
        'INSERT INTO kanban_project_members (id, project_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(memberId, projectId, currentUser.id, 'lead', nowMs),
      ...columnRecords.map((col) =>
        c.env.DB.prepare(
          'INSERT INTO kanban_columns (id, project_id, status_key, name, tone, wip_limit, position) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          col.id,
          col.projectId,
          col.statusKey,
          col.name,
          col.tone,
          col.wipLimit,
          col.position,
        ),
      ),
    ];

    await c.env.DB.batch(statements);
    await appendProjectToRestrictedConnector(db, c.get('aiConnector'), projectId);

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'kanban.project.create',
      targetType: 'kanban_project',
      targetId: projectId,
      status: 'success',
      metadata: {
        key: parsed.data.key,
        name: parsed.data.name,
        boardType,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json(
      {
        project: {
          id: projectId,
          key: parsed.data.key,
          name: parsed.data.name,
          description,
          icon,
          tone,
          boardType,
          issueCounter: 0,
          leadUserId: currentUser.id,
          canEdit: true,
          canAdmin: true,
          issueCount: 0,
          openIssueCount: 0,
          columns: columnRecords,
          activeSprint: null,
          members: [
            {
              id: memberId,
              userId: currentUser.id,
              role: 'lead' as const,
              email: currentUser.email,
              name: currentUser.name,
              createdAt: now.toISOString(),
            },
          ],
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      },
      201,
    );
  });

  router.patch('/projects/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchProjectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('id');
    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canAdmin) {
      return c.json({ error: 'Permissão de líder do projeto necessária.' }, 403);
    }

    const now = new Date();
    const updates: Partial<typeof kanbanProjects.$inferInsert> = {
      updatedAt: now,
    };
    if (parsed.data.name !== undefined) updates.name = parsed.data.name;
    if (parsed.data.description !== undefined) updates.description = parsed.data.description;
    if (parsed.data.icon !== undefined) updates.icon = parsed.data.icon;
    if (parsed.data.tone !== undefined) updates.tone = parsed.data.tone;
    if (parsed.data.boardType !== undefined) updates.boardType = parsed.data.boardType;

    await db.update(kanbanProjects).set(updates).where(eq(kanbanProjects.id, projectId));

    if (parsed.data.columns) {
      for (const colPatch of parsed.data.columns) {
        const colUpdates: Partial<typeof kanbanColumns.$inferInsert> = {};
        if (colPatch.name !== undefined) colUpdates.name = colPatch.name;
        if (colPatch.wipLimit !== undefined) colUpdates.wipLimit = colPatch.wipLimit;
        if (Object.keys(colUpdates).length > 0) {
          await db
            .update(kanbanColumns)
            .set(colUpdates)
            .where(and(eq(kanbanColumns.id, colPatch.id), eq(kanbanColumns.projectId, projectId)));
        }
      }
    }

    const [updatedProject, updatedColumns] = await Promise.all([
      db.select().from(kanbanProjects).where(eq(kanbanProjects.id, projectId)).get(),
      db
        .select()
        .from(kanbanColumns)
        .where(eq(kanbanColumns.projectId, projectId))
        .orderBy(asc(kanbanColumns.position))
        .all(),
    ]);

    const resolved = updatedProject ?? access.project;
    return c.json({
      project: {
        id: resolved.id,
        key: resolved.key,
        name: resolved.name,
        description: resolved.description,
        icon: resolved.icon,
        tone: resolved.tone,
        boardType: resolved.boardType,
        columns: updatedColumns,
        updatedAt: resolved.updatedAt.toISOString(),
      },
    });
  });

  router.post('/projects/:id/members', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = upsertMemberSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para membro.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('id');
    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canAdmin) {
      return c.json({ error: 'Permissão de líder do projeto necessária.' }, 403);
    }

    const targetUser = await db
      .select({ id: users.id, email: users.email, name: users.name, status: users.status })
      .from(users)
      .where(eq(users.id, parsed.data.userId))
      .get();
    if (!targetUser || targetUser.status === 'disabled') {
      return c.json({ error: 'Usuário não encontrado ou desativado.' }, 404);
    }

    const now = new Date();
    const memberId = crypto.randomUUID();
    await db
      .insert(kanbanProjectMembers)
      .values({
        id: memberId,
        projectId,
        userId: targetUser.id,
        role: parsed.data.role,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [kanbanProjectMembers.projectId, kanbanProjectMembers.userId],
        set: { role: parsed.data.role },
      });

    const saved = await db
      .select()
      .from(kanbanProjectMembers)
      .where(
        and(
          eq(kanbanProjectMembers.projectId, projectId),
          eq(kanbanProjectMembers.userId, targetUser.id),
        ),
      )
      .get();

    return c.json({
      member: {
        id: saved?.id ?? memberId,
        userId: targetUser.id,
        email: targetUser.email,
        name: targetUser.name,
        role: parsed.data.role,
        createdAt: (saved?.createdAt ?? now).toISOString(),
      },
    });
  });

  router.delete('/projects/:id/members/:userId', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('id');
    const targetUserId = c.req.param('userId');
    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canAdmin) {
      return c.json({ error: 'Permissão de líder do projeto necessária.' }, 403);
    }
    if (targetUserId === access.project.leadUserId) {
      return c.json({ error: 'Não é possível remover o líder do projeto.' }, 400);
    }

    const existing = await db
      .select()
      .from(kanbanProjectMembers)
      .where(
        and(
          eq(kanbanProjectMembers.projectId, projectId),
          eq(kanbanProjectMembers.userId, targetUserId),
        ),
      )
      .get();
    if (!existing) {
      return c.json({ error: 'Membro não encontrado no projeto.' }, 404);
    }

    await db.delete(kanbanProjectMembers).where(eq(kanbanProjectMembers.id, existing.id));
    return c.json({ ok: true });
  });

  return router;
}
