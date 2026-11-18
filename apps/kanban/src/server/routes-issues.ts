import { asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  createDb,
  githubIssueLinks,
  kanbanIssueActivities,
  kanbanIssueComments,
  kanbanIssues,
  kanbanSprints,
  recordAuditLog,
  users,
} from '@inovamail/db';
import {
  hasCycleInIssueTree,
  parseLabelsJson,
  resolveProjectAccess,
  serializeUserSummary,
} from './access.ts';
import { getRequestAuditContext } from './authMiddleware.ts';
import { parseIssueSearchQuery, parseYouTrackCommand } from './queryParser.ts';
import type { HonoAppContext, IssuePriority, IssueStatus, IssueType } from './types.ts';

const issueTypeSchema = z.enum(['epic', 'story', 'task', 'bug', 'subtask']);
const issueStatusSchema = z.enum([
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'cancelled',
]);
const issuePrioritySchema = z.enum(['lowest', 'low', 'medium', 'high', 'critical']);

const createIssueSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(100_000).optional(),
  type: issueTypeSchema.optional(),
  status: issueStatusSchema.optional(),
  priority: issuePrioritySchema.optional(),
  storyPoints: z.number().int().min(0).max(100).nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  sprintId: z.string().min(1).nullable().optional(),
  parentId: z.string().min(1).nullable().optional(),
  labels: z.array(z.string().trim().min(1).max(32)).max(15).optional(),
  dueDate: z.string().datetime().nullable().optional(),
});

const patchIssueSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(100_000).optional(),
  type: issueTypeSchema.optional(),
  status: issueStatusSchema.optional(),
  priority: issuePrioritySchema.optional(),
  storyPoints: z.number().int().min(0).max(100).nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  sprintId: z.string().min(1).nullable().optional(),
  parentId: z.string().min(1).nullable().optional(),
  labels: z.array(z.string().trim().min(1).max(32)).max(15).optional(),
  dueDate: z.string().datetime().nullable().optional(),
  position: z.number().int().min(0).max(100_000).optional(),
});

const commandSchema = z.object({
  command: z.string().trim().min(1).max(300),
});

const commentSchema = z.object({
  body: z.string().trim().min(1).max(4000),
});

function serializeIssue(
  issue: typeof kanbanIssues.$inferSelect,
  usersMap: Map<string, ReturnType<typeof serializeUserSummary>>,
  parentSummary: { id: string; issueKey: string; title: string; type: IssueType } | null,
  extras: { subtaskCount?: number; commentCount?: number } = {},
) {
  return {
    id: issue.id,
    projectId: issue.projectId,
    sprintId: issue.sprintId,
    parentId: issue.parentId,
    parent: parentSummary,
    issueNumber: issue.issueNumber,
    issueKey: issue.issueKey,
    title: issue.title,
    description: issue.description,
    type: issue.type,
    status: issue.status,
    priority: issue.priority,
    storyPoints: issue.storyPoints,
    assigneeId: issue.assigneeId,
    assignee: issue.assigneeId ? (usersMap.get(issue.assigneeId) ?? null) : null,
    reporterId: issue.reporterId,
    reporter: usersMap.get(issue.reporterId) ?? null,
    labels: parseLabelsJson(issue.labelsJson),
    dueDate: issue.dueDate ? issue.dueDate.toISOString() : null,
    position: issue.position,
    subtaskCount: extras.subtaskCount ?? 0,
    commentCount: extras.commentCount ?? 0,
    resolvedAt: issue.resolvedAt ? issue.resolvedAt.toISOString() : null,
    createdAt: issue.createdAt.toISOString(),
    updatedAt: issue.updatedAt.toISOString(),
  };
}

export function createIssuesRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/projects/:projectId/issues', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');

    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }

    const rawQuery = c.req.query('q') ?? '';
    const sprintParam = c.req.query('sprintId') ?? '';
    const statusParam = c.req.query('status') ?? '';
    const priorityParam = c.req.query('priority') ?? '';
    const typeParam = c.req.query('type') ?? '';
    const assigneeParam = c.req.query('assigneeId') ?? '';
    const parsedQuery = parseIssueSearchQuery(rawQuery);

    const [projectIssues, projectSprints] = await Promise.all([
      db
        .select()
        .from(kanbanIssues)
        .where(eq(kanbanIssues.projectId, projectId))
        .orderBy(asc(kanbanIssues.position), desc(kanbanIssues.updatedAt))
        .all(),
      db.select().from(kanbanSprints).where(eq(kanbanSprints.projectId, projectId)).all(),
    ]);

    const activeSprint = projectSprints.find((s) => s.status === 'active') ?? null;
    const issueIds = projectIssues.map((i) => i.id);
    const commentRows =
      issueIds.length > 0
        ? await db
            .select({ issueId: kanbanIssueComments.issueId })
            .from(kanbanIssueComments)
            .where(inArray(kanbanIssueComments.issueId, issueIds))
            .all()
        : [];

    const subtaskCountByParent = new Map<string, number>();
    for (const issue of projectIssues) {
      if (issue.parentId) {
        subtaskCountByParent.set(
          issue.parentId,
          (subtaskCountByParent.get(issue.parentId) ?? 0) + 1,
        );
      }
    }

    const commentCountByIssue = new Map<string, number>();
    for (const row of commentRows) {
      commentCountByIssue.set(row.issueId, (commentCountByIssue.get(row.issueId) ?? 0) + 1);
    }

    const userIds = Array.from(
      new Set(
        projectIssues.flatMap((issue) =>
          issue.assigneeId ? [issue.reporterId, issue.assigneeId] : [issue.reporterId],
        ),
      ),
    );
    const userRows =
      userIds.length > 0
        ? await db
            .select({
              id: users.id,
              email: users.email,
              name: users.name,
              role: users.role,
              status: users.status,
            })
            .from(users)
            .where(inArray(users.id, userIds))
            .all()
        : [];
    const usersMap = new Map(userRows.map((u) => [u.id, serializeUserSummary(u)]));
    const issueById = new Map(projectIssues.map((i) => [i.id, i]));

    const filtered = projectIssues.filter((issue) => {
      if (statusParam && issue.status !== statusParam) return false;
      if (priorityParam && issue.priority !== priorityParam) return false;
      if (typeParam && issue.type !== typeParam) return false;
      if (assigneeParam === 'unassigned' && issue.assigneeId !== null) return false;
      if (assigneeParam && assigneeParam !== 'unassigned' && issue.assigneeId !== assigneeParam) {
        return false;
      }
      if (sprintParam === 'backlog' && issue.sprintId !== null) return false;
      if (sprintParam === 'active' && (!activeSprint || issue.sprintId !== activeSprint.id)) {
        return false;
      }
      if (
        sprintParam &&
        sprintParam !== 'backlog' &&
        sprintParam !== 'active' &&
        issue.sprintId !== sprintParam
      ) {
        return false;
      }

      if (parsedQuery.statuses.length > 0 && !parsedQuery.statuses.includes(issue.status)) {
        return false;
      }
      if (parsedQuery.priorities.length > 0 && !parsedQuery.priorities.includes(issue.priority)) {
        return false;
      }
      if (parsedQuery.types.length > 0 && !parsedQuery.types.includes(issue.type)) {
        return false;
      }
      if (parsedQuery.sprintFilter === 'backlog' && issue.sprintId !== null) {
        return false;
      }
      if (
        parsedQuery.sprintFilter === 'active' &&
        (!activeSprint || issue.sprintId !== activeSprint.id)
      ) {
        return false;
      }

      const labels = parseLabelsJson(issue.labelsJson).map((item) => item.toLowerCase());
      if (parsedQuery.labels.some((lbl) => !labels.includes(lbl))) {
        return false;
      }

      if (parsedQuery.assigneeTerms.length > 0) {
        const assignee = issue.assigneeId ? usersMap.get(issue.assigneeId) : null;
        const matchesAssignee = parsedQuery.assigneeTerms.some((term) => {
          if (term === 'me') return issue.assigneeId === currentUser.id;
          if (term === 'unassigned') return issue.assigneeId === null;
          if (!assignee) return false;
          return (
            assignee.email.toLowerCase().includes(term) ||
            assignee.name.toLowerCase().includes(term)
          );
        });
        if (!matchesAssignee) return false;
      }

      if (parsedQuery.textTerms.length > 0) {
        const haystack =
          `${issue.issueKey} ${issue.title} ${issue.description} ${labels.join(' ')}`.toLowerCase();
        if (parsedQuery.textTerms.some((term) => !haystack.includes(term))) {
          return false;
        }
      }

      return true;
    });

    return c.json({
      issues: filtered.map((issue) => {
        const parent = issue.parentId ? issueById.get(issue.parentId) : undefined;
        return serializeIssue(
          issue,
          usersMap,
          parent
            ? {
                id: parent.id,
                issueKey: parent.issueKey,
                title: parent.title,
                type: parent.type,
              }
            : null,
          {
            subtaskCount: subtaskCountByParent.get(issue.id) ?? 0,
            commentCount: commentCountByIssue.get(issue.id) ?? 0,
          },
        );
      }),
    });
  });

  router.post('/projects/:projectId/issues', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createIssueSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para issue.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');

    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }
    if (!access.canEdit) {
      return c.json({ error: 'Sem permissão para criar issues neste projeto.' }, 403);
    }

    if (parsed.data.parentId) {
      const parentIssue = await db
        .select({ id: kanbanIssues.id, projectId: kanbanIssues.projectId })
        .from(kanbanIssues)
        .where(eq(kanbanIssues.id, parsed.data.parentId))
        .get();
      if (!parentIssue || parentIssue.projectId !== projectId) {
        return c.json({ error: 'Issue pai inválida para este projeto.' }, 400);
      }
    }

    if (parsed.data.sprintId) {
      const targetSprint = await db
        .select({ id: kanbanSprints.id, projectId: kanbanSprints.projectId })
        .from(kanbanSprints)
        .where(eq(kanbanSprints.id, parsed.data.sprintId))
        .get();
      if (!targetSprint || targetSprint.projectId !== projectId) {
        return c.json({ error: 'Sprint inválida para este projeto.' }, 400);
      }
    }

    if (parsed.data.assigneeId) {
      const assigneeUser = await db
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.id, parsed.data.assigneeId))
        .get();
      if (!assigneeUser || assigneeUser.status === 'disabled') {
        return c.json({ error: 'Responsável inválido ou desativado.' }, 400);
      }
    }

    const now = new Date();
    const nowMs = now.getTime();
    const counterRow = await c.env.DB.prepare(
      'UPDATE kanban_projects SET issue_counter = issue_counter + 1, updated_at = ? WHERE id = ? RETURNING issue_counter',
    )
      .bind(nowMs, projectId)
      .first<{ issue_counter: number }>();

    if (!counterRow) {
      return c.json({ error: 'Falha ao reservar número da issue.' }, 500);
    }

    const issueNumber = Number(counterRow.issue_counter);
    const issueKey = `${access.project.key}-${issueNumber}`;
    const issueId = crypto.randomUUID();
    const type: IssueType = parsed.data.type ?? 'task';
    const status: IssueStatus = parsed.data.status ?? 'todo';
    const priority: IssuePriority = parsed.data.priority ?? 'medium';
    const labels = Array.from(new Set(parsed.data.labels ?? []));
    const dueDateMs = parsed.data.dueDate ? Date.parse(parsed.data.dueDate) : null;
    const resolvedAtMs = status === 'done' ? nowMs : null;

    await c.env.DB.batch([
      c.env.DB.prepare(
        'INSERT INTO kanban_issues (id, project_id, sprint_id, parent_id, issue_number, issue_key, title, description, type, status, priority, story_points, assignee_id, reporter_id, labels_json, due_date, position, resolved_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        issueId,
        projectId,
        parsed.data.sprintId ?? null,
        parsed.data.parentId ?? null,
        issueNumber,
        issueKey,
        parsed.data.title,
        parsed.data.description ?? '',
        type,
        status,
        priority,
        parsed.data.storyPoints ?? null,
        parsed.data.assigneeId ?? null,
        currentUser.id,
        JSON.stringify(labels),
        dueDateMs,
        issueNumber,
        resolvedAtMs,
        nowMs,
        nowMs,
      ),
      c.env.DB.prepare(
        'INSERT INTO kanban_issue_activities (id, issue_id, actor_id, field, from_value, to_value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(crypto.randomUUID(), issueId, currentUser.id, 'created', null, issueKey, nowMs),
    ]);

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'kanban.issue.create',
      targetType: 'kanban_issue',
      targetId: issueId,
      status: 'success',
      metadata: {
        projectId,
        issueKey,
        type,
        priority,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    const created = await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get();
    if (!created) {
      return c.json({ error: 'Falha ao carregar issue criada.' }, 500);
    }

    const userIds = created.assigneeId
      ? [created.reporterId, created.assigneeId]
      : [created.reporterId];
    const userRows = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        status: users.status,
      })
      .from(users)
      .where(inArray(users.id, userIds))
      .all();
    const usersMap = new Map(userRows.map((u) => [u.id, serializeUserSummary(u)]));

    return c.json({ issue: serializeIssue(created, usersMap, null) }, 201);
  });

  router.get('/issues/:id', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const issueId = c.req.param('id');

    const issue = await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get();
    if (!issue) {
      return c.json({ error: 'Issue não encontrada.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      issue.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }

    const [parentRow, subtaskRows, commentRows, activityRows, githubLinkRows] = await Promise.all([
      issue.parentId
        ? db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issue.parentId)).get()
        : Promise.resolve(undefined),
      db
        .select()
        .from(kanbanIssues)
        .where(eq(kanbanIssues.parentId, issueId))
        .orderBy(asc(kanbanIssues.issueNumber))
        .all(),
      db
        .select()
        .from(kanbanIssueComments)
        .where(eq(kanbanIssueComments.issueId, issueId))
        .orderBy(asc(kanbanIssueComments.createdAt))
        .all(),
      db
        .select()
        .from(kanbanIssueActivities)
        .where(eq(kanbanIssueActivities.issueId, issueId))
        .orderBy(desc(kanbanIssueActivities.createdAt))
        .all(),
      db
        .select()
        .from(githubIssueLinks)
        .where(eq(githubIssueLinks.issueId, issueId))
        .orderBy(desc(githubIssueLinks.updatedAt))
        .all(),
    ]);

    const userIds = Array.from(
      new Set([
        issue.reporterId,
        ...(issue.assigneeId ? [issue.assigneeId] : []),
        ...subtaskRows.flatMap((s) =>
          s.assigneeId ? [s.reporterId, s.assigneeId] : [s.reporterId],
        ),
        ...commentRows.map((cmt) => cmt.authorId),
        ...activityRows.map((act) => act.actorId),
      ]),
    );

    const userRows =
      userIds.length > 0
        ? await db
            .select({
              id: users.id,
              email: users.email,
              name: users.name,
              role: users.role,
              status: users.status,
            })
            .from(users)
            .where(inArray(users.id, userIds))
            .all()
        : [];
    const usersMap = new Map(userRows.map((u) => [u.id, serializeUserSummary(u)]));

    const parentSummary = parentRow
      ? {
          id: parentRow.id,
          issueKey: parentRow.issueKey,
          title: parentRow.title,
          type: parentRow.type,
        }
      : null;

    return c.json({
      issue: serializeIssue(issue, usersMap, parentSummary, {
        subtaskCount: subtaskRows.length,
        commentCount: commentRows.length,
      }),
      canEdit: access.canEdit,
      canAdmin: access.canAdmin,
      subtasks: subtaskRows.map((sub) =>
        serializeIssue(sub, usersMap, {
          id: issue.id,
          issueKey: issue.issueKey,
          title: issue.title,
          type: issue.type,
        }),
      ),
      comments: commentRows.map((cmt) => ({
        id: cmt.id,
        issueId: cmt.issueId,
        authorId: cmt.authorId,
        author: usersMap.get(cmt.authorId) ?? null,
        body: cmt.body,
        createdAt: cmt.createdAt.toISOString(),
        updatedAt: cmt.updatedAt.toISOString(),
      })),
      activities: activityRows.map((act) => ({
        id: act.id,
        issueId: act.issueId,
        actorId: act.actorId,
        actor: usersMap.get(act.actorId) ?? null,
        field: act.field,
        fromValue: act.fromValue,
        toValue: act.toValue,
        createdAt: act.createdAt.toISOString(),
      })),
      githubLinks: githubLinkRows.map((link) => ({
        id: link.id,
        projectId: link.projectId,
        issueId: link.issueId,
        repoFullName: link.repoFullName,
        kind: link.kind,
        number: link.number,
        title: link.title,
        htmlUrl: link.htmlUrl,
        state: link.state,
        authorLogin: link.authorLogin,
        branchName: link.branchName,
        syncedAt: link.syncedAt.toISOString(),
        createdAt: link.createdAt.toISOString(),
        updatedAt: link.updatedAt.toISOString(),
      })),
    });
  });

  router.patch('/issues/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchIssueSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para issue.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const issueId = c.req.param('id');

    const issue = await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get();
    if (!issue) {
      return c.json({ error: 'Issue não encontrada.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      issue.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para editar issues neste projeto.' }, 403);
    }

    if (parsed.data.parentId !== undefined && parsed.data.parentId !== issue.parentId) {
      if (parsed.data.parentId !== null) {
        const parentRow = await db
          .select({ id: kanbanIssues.id, projectId: kanbanIssues.projectId })
          .from(kanbanIssues)
          .where(eq(kanbanIssues.id, parsed.data.parentId))
          .get();
        if (!parentRow || parentRow.projectId !== issue.projectId) {
          return c.json({ error: 'Issue pai inválida para este projeto.' }, 400);
        }
        const cyclic = await hasCycleInIssueTree(
          db,
          issue.projectId,
          issue.id,
          parsed.data.parentId,
        );
        if (cyclic) {
          return c.json({ error: 'Não é possível criar ciclo hierárquico entre issues.' }, 400);
        }
      }
    }

    if (parsed.data.sprintId !== undefined && parsed.data.sprintId !== null) {
      const targetSprint = await db
        .select({ id: kanbanSprints.id, projectId: kanbanSprints.projectId })
        .from(kanbanSprints)
        .where(eq(kanbanSprints.id, parsed.data.sprintId))
        .get();
      if (!targetSprint || targetSprint.projectId !== issue.projectId) {
        return c.json({ error: 'Sprint inválida para este projeto.' }, 400);
      }
    }

    if (parsed.data.assigneeId !== undefined && parsed.data.assigneeId !== null) {
      const assigneeUser = await db
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.id, parsed.data.assigneeId))
        .get();
      if (!assigneeUser || assigneeUser.status === 'disabled') {
        return c.json({ error: 'Responsável inválido ou desativado.' }, 400);
      }
    }

    const now = new Date();
    const nextStatus = parsed.data.status ?? issue.status;
    let resolvedAt = issue.resolvedAt;
    if (nextStatus === 'done' && issue.status !== 'done') {
      resolvedAt = now;
    } else if (nextStatus !== 'done' && issue.status === 'done') {
      resolvedAt = null;
    }

    const nextLabels =
      parsed.data.labels !== undefined
        ? Array.from(new Set(parsed.data.labels))
        : parseLabelsJson(issue.labelsJson);

    const activityDrafts: Array<{
      field: string;
      fromValue: string | null;
      toValue: string | null;
    }> = [];
    if (parsed.data.status !== undefined && parsed.data.status !== issue.status) {
      activityDrafts.push({
        field: 'status',
        fromValue: issue.status,
        toValue: parsed.data.status,
      });
    }
    if (parsed.data.priority !== undefined && parsed.data.priority !== issue.priority) {
      activityDrafts.push({
        field: 'priority',
        fromValue: issue.priority,
        toValue: parsed.data.priority,
      });
    }
    if (parsed.data.type !== undefined && parsed.data.type !== issue.type) {
      activityDrafts.push({ field: 'type', fromValue: issue.type, toValue: parsed.data.type });
    }
    if (parsed.data.assigneeId !== undefined && parsed.data.assigneeId !== issue.assigneeId) {
      activityDrafts.push({
        field: 'assignee',
        fromValue: issue.assigneeId,
        toValue: parsed.data.assigneeId,
      });
    }
    if (parsed.data.sprintId !== undefined && parsed.data.sprintId !== issue.sprintId) {
      activityDrafts.push({
        field: 'sprint',
        fromValue: issue.sprintId,
        toValue: parsed.data.sprintId,
      });
    }
    if (parsed.data.storyPoints !== undefined && parsed.data.storyPoints !== issue.storyPoints) {
      activityDrafts.push({
        field: 'story_points',
        fromValue: issue.storyPoints !== null ? String(issue.storyPoints) : null,
        toValue: parsed.data.storyPoints !== null ? String(parsed.data.storyPoints) : null,
      });
    }
    if (parsed.data.title !== undefined && parsed.data.title !== issue.title) {
      activityDrafts.push({ field: 'title', fromValue: issue.title, toValue: parsed.data.title });
    }

    await db
      .update(kanbanIssues)
      .set({
        title: parsed.data.title ?? issue.title,
        description: parsed.data.description ?? issue.description,
        type: parsed.data.type ?? issue.type,
        status: nextStatus,
        priority: parsed.data.priority ?? issue.priority,
        storyPoints:
          parsed.data.storyPoints !== undefined ? parsed.data.storyPoints : issue.storyPoints,
        assigneeId:
          parsed.data.assigneeId !== undefined ? parsed.data.assigneeId : issue.assigneeId,
        sprintId: parsed.data.sprintId !== undefined ? parsed.data.sprintId : issue.sprintId,
        parentId: parsed.data.parentId !== undefined ? parsed.data.parentId : issue.parentId,
        labelsJson: JSON.stringify(nextLabels),
        dueDate:
          parsed.data.dueDate !== undefined
            ? parsed.data.dueDate
              ? new Date(parsed.data.dueDate)
              : null
            : issue.dueDate,
        position: parsed.data.position ?? issue.position,
        resolvedAt,
        updatedAt: now,
      })
      .where(eq(kanbanIssues.id, issueId));

    if (activityDrafts.length > 0) {
      await db.insert(kanbanIssueActivities).values(
        activityDrafts.map((item) => ({
          id: crypto.randomUUID(),
          issueId,
          actorId: currentUser.id,
          field: item.field,
          fromValue: item.fromValue,
          toValue: item.toValue,
          createdAt: now,
        })),
      );
    }

    const updated = await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get();
    const resolved = updated ?? issue;
    const userIds = resolved.assigneeId
      ? [resolved.reporterId, resolved.assigneeId]
      : [resolved.reporterId];
    const userRows = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        status: users.status,
      })
      .from(users)
      .where(inArray(users.id, userIds))
      .all();
    const usersMap = new Map(userRows.map((u) => [u.id, serializeUserSummary(u)]));

    return c.json({ issue: serializeIssue(resolved, usersMap, null) });
  });

  router.post('/issues/:id/command', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = commandSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Comando inválido.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const issueId = c.req.param('id');

    const issue = await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get();
    if (!issue) {
      return c.json({ error: 'Issue não encontrada.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      issue.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para executar comandos neste projeto.' }, 403);
    }

    const parsedCommand = parseYouTrackCommand(parsed.data.command);
    if (!parsedCommand.ok) {
      return c.json({ error: parsedCommand.error }, 400);
    }

    const patch = parsedCommand.patch;
    let nextAssigneeId = issue.assigneeId;
    if (patch.assigneeTarget === 'me') {
      nextAssigneeId = currentUser.id;
    } else if (patch.assigneeTarget === 'unassigned') {
      nextAssigneeId = null;
    } else if (patch.assigneeTarget) {
      const term = patch.assigneeTarget.toLowerCase();
      const activeUsers = await db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(ne(users.status, 'disabled'))
        .all();
      const matchedUser = activeUsers.find(
        (u) => u.email.toLowerCase() === term || u.email.toLowerCase().startsWith(term),
      );
      if (!matchedUser) {
        return c.json({ error: `Usuário não encontrado para "${patch.assigneeTarget}".` }, 400);
      }
      nextAssigneeId = matchedUser.id;
    }

    let nextSprintId = issue.sprintId;
    if (patch.sprintTarget === 'backlog') {
      nextSprintId = null;
    } else if (patch.sprintTarget === 'active') {
      const sprints = await db
        .select()
        .from(kanbanSprints)
        .where(eq(kanbanSprints.projectId, issue.projectId))
        .all();
      const activeSprint = sprints.find((s) => s.status === 'active');
      if (!activeSprint) {
        return c.json({ error: 'Nenhuma sprint ativa encontrada neste projeto.' }, 400);
      }
      nextSprintId = activeSprint.id;
    }

    const currentLabels = parseLabelsJson(issue.labelsJson);
    const removeSet = new Set(patch.removeLabels.map((item) => item.toLowerCase()));
    const nextLabels = Array.from(
      new Set([
        ...currentLabels.filter((lbl) => !removeSet.has(lbl.toLowerCase())),
        ...patch.addLabels,
      ]),
    );

    const now = new Date();
    const nextStatus = patch.status ?? issue.status;
    const nextPriority = patch.priority ?? issue.priority;
    const nextType = patch.type ?? issue.type;
    const nextPoints = patch.storyPoints !== undefined ? patch.storyPoints : issue.storyPoints;
    let resolvedAt = issue.resolvedAt;
    if (nextStatus === 'done' && issue.status !== 'done') {
      resolvedAt = now;
    } else if (nextStatus !== 'done' && issue.status === 'done') {
      resolvedAt = null;
    }

    await db
      .update(kanbanIssues)
      .set({
        status: nextStatus,
        priority: nextPriority,
        type: nextType,
        storyPoints: nextPoints,
        assigneeId: nextAssigneeId,
        sprintId: nextSprintId,
        labelsJson: JSON.stringify(nextLabels),
        resolvedAt,
        updatedAt: now,
      })
      .where(eq(kanbanIssues.id, issueId));

    const activityDrafts: Array<{
      field: string;
      fromValue: string | null;
      toValue: string | null;
    }> = [];
    if (nextStatus !== issue.status) {
      activityDrafts.push({ field: 'status', fromValue: issue.status, toValue: nextStatus });
    }
    if (nextPriority !== issue.priority) {
      activityDrafts.push({ field: 'priority', fromValue: issue.priority, toValue: nextPriority });
    }
    if (nextType !== issue.type) {
      activityDrafts.push({ field: 'type', fromValue: issue.type, toValue: nextType });
    }
    if (nextPoints !== issue.storyPoints) {
      activityDrafts.push({
        field: 'story_points',
        fromValue: issue.storyPoints !== null ? String(issue.storyPoints) : null,
        toValue: nextPoints !== null ? String(nextPoints) : null,
      });
    }
    if (nextAssigneeId !== issue.assigneeId) {
      activityDrafts.push({
        field: 'assignee',
        fromValue: issue.assigneeId,
        toValue: nextAssigneeId,
      });
    }
    if (nextSprintId !== issue.sprintId) {
      activityDrafts.push({ field: 'sprint', fromValue: issue.sprintId, toValue: nextSprintId });
    }
    if (patch.addLabels.length > 0 || patch.removeLabels.length > 0) {
      activityDrafts.push({
        field: 'labels',
        fromValue: currentLabels.join(', '),
        toValue: nextLabels.join(', '),
      });
    }

    if (activityDrafts.length > 0) {
      await db.insert(kanbanIssueActivities).values(
        activityDrafts.map((item) => ({
          id: crypto.randomUUID(),
          issueId,
          actorId: currentUser.id,
          field: item.field,
          fromValue: item.fromValue,
          toValue: item.toValue,
          createdAt: now,
        })),
      );
    }

    const updated = await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get();
    const resolved = updated ?? issue;
    const userIds = resolved.assigneeId
      ? [resolved.reporterId, resolved.assigneeId]
      : [resolved.reporterId];
    const userRows = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        status: users.status,
      })
      .from(users)
      .where(inArray(users.id, userIds))
      .all();
    const usersMap = new Map(userRows.map((u) => [u.id, serializeUserSummary(u)]));

    return c.json({
      issue: serializeIssue(resolved, usersMap, null),
      appliedFields: activityDrafts.map((item) => item.field),
    });
  });

  router.delete('/issues/:id', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const issueId = c.req.param('id');

    const issue = await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get();
    if (!issue) {
      return c.json({ error: 'Issue não encontrada.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      issue.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para remover issue.' }, 403);
    }
    if (!access.canAdmin && issue.reporterId !== currentUser.id) {
      return c.json(
        { error: 'Apenas o criador ou líder do projeto pode excluir esta issue.' },
        403,
      );
    }

    await db.delete(kanbanIssues).where(eq(kanbanIssues.id, issueId));

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'kanban.issue.delete',
      targetType: 'kanban_issue',
      targetId: issueId,
      status: 'success',
      metadata: { projectId: issue.projectId, issueKey: issue.issueKey },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  router.post('/issues/:id/comments', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = commentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Comentário inválido.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const issueId = c.req.param('id');

    const issue = await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get();
    if (!issue) {
      return c.json({ error: 'Issue não encontrada.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      issue.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }

    const now = new Date();
    const commentId = crypto.randomUUID();
    await db.insert(kanbanIssueComments).values({
      id: commentId,
      issueId,
      authorId: currentUser.id,
      body: parsed.data.body,
      createdAt: now,
      updatedAt: now,
    });

    return c.json(
      {
        comment: {
          id: commentId,
          issueId,
          authorId: currentUser.id,
          author: serializeUserSummary(currentUser),
          body: parsed.data.body,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      },
      201,
    );
  });

  router.delete('/comments/:commentId', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const commentId = c.req.param('commentId');

    const comment = await db
      .select()
      .from(kanbanIssueComments)
      .where(eq(kanbanIssueComments.id, commentId))
      .get();
    if (!comment) {
      return c.json({ error: 'Comentário não encontrado.' }, 404);
    }

    const issue = await db
      .select({ projectId: kanbanIssues.projectId })
      .from(kanbanIssues)
      .where(eq(kanbanIssues.id, comment.issueId))
      .get();
    if (!issue) {
      return c.json({ error: 'Issue não encontrada.' }, 404);
    }

    const access = await resolveProjectAccess(
      db,
      issue.projectId,
      currentUser,
      c.get('aiConnector'),
    );
    const canDelete =
      comment.authorId === currentUser.id || access?.canAdmin || currentUser.role === 'admin';
    if (!canDelete) {
      return c.json({ error: 'Sem permissão para excluir comentário.' }, 403);
    }

    await db.delete(kanbanIssueComments).where(eq(kanbanIssueComments.id, commentId));
    return c.json({ ok: true });
  });

  router.get('/projects/:projectId/metrics', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const projectId = c.req.param('projectId');

    const access = await resolveProjectAccess(db, projectId, currentUser, c.get('aiConnector'));
    if (!access) {
      return c.json({ error: 'Projeto não encontrado.' }, 404);
    }

    const [projectIssues, projectSprints] = await Promise.all([
      db.select().from(kanbanIssues).where(eq(kanbanIssues.projectId, projectId)).all(),
      db.select().from(kanbanSprints).where(eq(kanbanSprints.projectId, projectId)).all(),
    ]);

    const assigneeIds = Array.from(
      new Set(projectIssues.map((i) => i.assigneeId).filter((id): id is string => Boolean(id))),
    );
    const userRows =
      assigneeIds.length > 0
        ? await db
            .select({ id: users.id, name: users.name, email: users.email })
            .from(users)
            .where(inArray(users.id, assigneeIds))
            .all()
        : [];
    const userLookup = new Map(userRows.map((u) => [u.id, u]));

    const byStatus: Record<IssueStatus, number> = {
      backlog: 0,
      todo: 0,
      in_progress: 0,
      in_review: 0,
      done: 0,
      cancelled: 0,
    };
    const byPriority: Record<IssuePriority, number> = {
      lowest: 0,
      low: 0,
      medium: 0,
      high: 0,
      critical: 0,
    };
    const byType: Record<IssueType, number> = {
      epic: 0,
      story: 0,
      task: 0,
      bug: 0,
      subtask: 0,
    };

    const workloadMap = new Map<
      string,
      {
        userId: string;
        name: string;
        email: string;
        openCount: number;
        doneCount: number;
        points: number;
      }
    >();

    let totalPoints = 0;
    let donePoints = 0;
    for (const issue of projectIssues) {
      byStatus[issue.status] += 1;
      byPriority[issue.priority] += 1;
      byType[issue.type] += 1;
      const pts = issue.storyPoints ?? 0;
      totalPoints += pts;
      if (issue.status === 'done') donePoints += pts;

      const key = issue.assigneeId ?? 'unassigned';
      const user = issue.assigneeId ? userLookup.get(issue.assigneeId) : null;
      const current = workloadMap.get(key) ?? {
        userId: key,
        name: user?.name ?? 'Não atribuído',
        email: user?.email ?? '',
        openCount: 0,
        doneCount: 0,
        points: 0,
      };
      if (issue.status === 'done' || issue.status === 'cancelled') {
        current.doneCount += 1;
      } else {
        current.openCount += 1;
      }
      current.points += pts;
      workloadMap.set(key, current);
    }

    const activeSprint = projectSprints.find((s) => s.status === 'active') ?? null;
    const sprintIssues = activeSprint
      ? projectIssues.filter((i) => i.sprintId === activeSprint.id)
      : [];

    return c.json({
      totals: {
        issues: projectIssues.length,
        openIssues: projectIssues.length - byStatus.done - byStatus.cancelled,
        doneIssues: byStatus.done,
        totalPoints,
        donePoints,
      },
      byStatus,
      byPriority,
      byType,
      workload: Array.from(workloadMap.values()).sort((a, b) => b.openCount - a.openCount),
      activeSprint: activeSprint
        ? {
            id: activeSprint.id,
            name: activeSprint.name,
            totalIssues: sprintIssues.length,
            doneIssues: sprintIssues.filter((i) => i.status === 'done').length,
            totalPoints: sprintIssues.reduce((acc, i) => acc + (i.storyPoints ?? 0), 0),
            donePoints: sprintIssues
              .filter((i) => i.status === 'done')
              .reduce((acc, i) => acc + (i.storyPoints ?? 0), 0),
          }
        : null,
    });
  });

  return router;
}
