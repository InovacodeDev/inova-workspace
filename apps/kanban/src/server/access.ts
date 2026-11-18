import { and, eq } from 'drizzle-orm';
import type { AppDb } from '@inovamail/db';
import {
  aiConnectors,
  kanbanColumns,
  kanbanIssueActivities,
  kanbanIssues,
  kanbanProjectMembers,
  kanbanProjects,
  kanbanSprints,
} from '@inovamail/db';
import type { AiConnectorContext, IssueStatus, ProjectRole, UserRecord } from './types.ts';

export interface DefaultColumnDefinition {
  statusKey: IssueStatus;
  name: string;
  tone: 'secondary' | 'primary' | 'accent' | 'warning' | 'success' | 'danger';
  wipLimit: number | null;
  position: number;
}

export const DEFAULT_KANBAN_COLUMNS: ReadonlyArray<DefaultColumnDefinition> = [
  { statusKey: 'backlog', name: 'Backlog', tone: 'secondary', wipLimit: null, position: 0 },
  { statusKey: 'todo', name: 'A Fazer', tone: 'accent', wipLimit: null, position: 1 },
  { statusKey: 'in_progress', name: 'Em Progresso', tone: 'primary', wipLimit: 5, position: 2 },
  { statusKey: 'in_review', name: 'Em Revisão', tone: 'warning', wipLimit: 3, position: 3 },
  { statusKey: 'done', name: 'Concluído', tone: 'success', wipLimit: null, position: 4 },
];

export interface ResolvedProjectAccess {
  project: typeof kanbanProjects.$inferSelect;
  membershipRole: ProjectRole | null;
  canView: boolean;
  canEdit: boolean;
  canAdmin: boolean;
}

export function serializeUserSummary(user: {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  status: 'pending' | 'active' | 'disabled';
}) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
  };
}

export function parseLabelsJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function resolveProjectAccess(
  db: AppDb,
  projectId: string,
  user: UserRecord,
  aiConnector?: AiConnectorContext | null,
): Promise<ResolvedProjectAccess | null> {
  if (
    aiConnector &&
    aiConnector.projectIds.length > 0 &&
    !aiConnector.projectIds.includes(projectId)
  ) {
    return null;
  }

  const project = await db
    .select()
    .from(kanbanProjects)
    .where(eq(kanbanProjects.id, projectId))
    .get();
  if (!project) return null;

  const membership = await db
    .select()
    .from(kanbanProjectMembers)
    .where(
      and(eq(kanbanProjectMembers.projectId, projectId), eq(kanbanProjectMembers.userId, user.id)),
    )
    .get();

  const membershipRole = membership?.role ?? null;
  if (user.role === 'admin') {
    return {
      project,
      membershipRole,
      canView: true,
      canEdit: true,
      canAdmin: true,
    };
  }

  if (aiConnector?.mode === 'user' && !membership && project.leadUserId !== user.id) {
    return null;
  }

  return {
    project,
    membershipRole,
    canView: true,
    canEdit: membershipRole !== 'viewer',
    canAdmin: membershipRole === 'lead' || project.leadUserId === user.id,
  };
}

export async function appendProjectToRestrictedConnector(
  db: AppDb,
  aiConnector: AiConnectorContext | null | undefined,
  projectId: string,
): Promise<void> {
  if (!aiConnector || aiConnector.projectIds.length === 0) {
    return;
  }
  if (aiConnector.projectIds.includes(projectId)) {
    return;
  }
  const nextProjectIds = [...aiConnector.projectIds, projectId];
  await db
    .update(aiConnectors)
    .set({
      projectIdsJson: JSON.stringify(nextProjectIds),
      updatedAt: new Date(),
    })
    .where(eq(aiConnectors.id, aiConnector.id));
  aiConnector.projectIds = nextProjectIds;
}

export async function hasCycleInIssueTree(
  db: AppDb,
  projectId: string,
  issueId: string,
  targetParentId: string,
): Promise<boolean> {
  if (targetParentId === issueId) {
    return true;
  }

  const visited = new Set<string>([issueId]);
  let cursor: string | null = targetParentId;

  while (cursor) {
    if (visited.has(cursor)) {
      return true;
    }
    visited.add(cursor);

    const parentRow = await db
      .select({
        id: kanbanIssues.id,
        parentId: kanbanIssues.parentId,
        projectId: kanbanIssues.projectId,
      })
      .from(kanbanIssues)
      .where(eq(kanbanIssues.id, cursor))
      .get();

    if (!parentRow || parentRow.projectId !== projectId) {
      return true;
    }
    cursor = parentRow.parentId;
  }

  return false;
}

export async function ensureInitialKanbanSeed(db: AppDb, userId: string): Promise<void> {
  const existing = await db.select({ id: kanbanProjects.id }).from(kanbanProjects).limit(1).all();
  if (existing.length > 0) {
    return;
  }

  const now = new Date();
  const twoWeeksMs = 14 * 24 * 60 * 60 * 1000;
  const projectId = 'proj-inova';
  const sprintId = 'sprint-inova-1';
  const epicId = 'issue-inova-1';
  const storyId = 'issue-inova-2';
  const taskId = 'issue-inova-3';
  const bugId = 'issue-inova-4';

  try {
    await db
      .insert(kanbanProjects)
      .values({
        id: projectId,
        key: 'INOVA',
        name: 'InovaWorkspace Core',
        description: 'Planejamento de entregas, bugs e sprints da suíte corporativa Inovacode.',
        icon: 'Kanban',
        tone: 'primary',
        boardType: 'scrum',
        issueCounter: 4,
        leadUserId: userId,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(kanbanProjectMembers)
      .values({
        id: 'kpm-inova-seed',
        projectId,
        userId,
        role: 'lead',
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(kanbanColumns)
      .values(
        DEFAULT_KANBAN_COLUMNS.map((col) => ({
          id: `col-${projectId}-${col.statusKey}`,
          projectId,
          statusKey: col.statusKey,
          name: col.name,
          tone: col.tone,
          wipLimit: col.wipLimit,
          position: col.position,
        })),
      )
      .onConflictDoNothing();

    await db
      .insert(kanbanSprints)
      .values({
        id: sprintId,
        projectId,
        name: 'Sprint 1 — Lançamento Docs & Kanban',
        goal: 'Entregar base de conhecimento e quadro ágil integrados ao D1 inovacode.',
        status: 'active',
        startsAt: now,
        endsAt: new Date(now.getTime() + twoWeeksMs),
        completedAt: null,
        createdAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(kanbanIssues)
      .values([
        {
          id: epicId,
          projectId,
          sprintId: null,
          parentId: null,
          issueNumber: 1,
          issueKey: 'INOVA-1',
          title: 'Expansão da suíte colaborativa InovaWorkspace',
          description: 'Agrupa as entregas de documentação corporativa e gestão ágil no edge.',
          type: 'epic',
          status: 'in_progress',
          priority: 'high',
          storyPoints: 13,
          assigneeId: userId,
          reporterId: userId,
          labelsJson: JSON.stringify(['roadmap', 'plataforma']),
          position: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: storyId,
          projectId,
          sprintId,
          parentId: epicId,
          issueNumber: 2,
          issueKey: 'INOVA-2',
          title: 'Implementar quadros com limite WIP e sprints Scrum',
          description:
            'Permitir visualização por colunas, controle WIP e encerramento de sprint com rollover.',
          type: 'story',
          status: 'in_progress',
          priority: 'high',
          storyPoints: 5,
          assigneeId: userId,
          reporterId: userId,
          labelsJson: JSON.stringify(['kanban', 'scrum']),
          position: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: taskId,
          projectId,
          sprintId,
          parentId: epicId,
          issueNumber: 3,
          issueKey: 'INOVA-3',
          title: 'Configurar sintaxe de comandos rápidos estilo YouTrack',
          description: 'Suportar status, prioridade, story points e labels pela barra de comandos.',
          type: 'task',
          status: 'todo',
          priority: 'medium',
          storyPoints: 3,
          assigneeId: userId,
          reporterId: userId,
          labelsJson: JSON.stringify(['youtrack', 'ux']),
          position: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: bugId,
          projectId,
          sprintId,
          parentId: null,
          issueNumber: 4,
          issueKey: 'INOVA-4',
          title: 'Validar proteção contra ciclo ao vincular issue pai',
          description:
            'Garantir HTTP 400 caso uma tarefa tente apontar para si mesma ou descendente.',
          type: 'bug',
          status: 'in_review',
          priority: 'critical',
          storyPoints: 2,
          assigneeId: userId,
          reporterId: userId,
          labelsJson: JSON.stringify(['seguranca', 'api']),
          position: 0,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(kanbanIssueActivities)
      .values([
        {
          id: 'act-seed-1',
          issueId: epicId,
          actorId: userId,
          field: 'created',
          fromValue: null,
          toValue: 'INOVA-1',
          createdAt: now,
        },
        {
          id: 'act-seed-2',
          issueId: storyId,
          actorId: userId,
          field: 'created',
          fromValue: null,
          toValue: 'INOVA-2',
          createdAt: now,
        },
        {
          id: 'act-seed-3',
          issueId: taskId,
          actorId: userId,
          field: 'created',
          fromValue: null,
          toValue: 'INOVA-3',
          createdAt: now,
        },
        {
          id: 'act-seed-4',
          issueId: bugId,
          actorId: userId,
          field: 'created',
          fromValue: null,
          toValue: 'INOVA-4',
          createdAt: now,
        },
      ])
      .onConflictDoNothing();
  } catch {
    return;
  }
}
