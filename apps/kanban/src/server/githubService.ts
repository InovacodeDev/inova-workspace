import { and, eq, inArray } from 'drizzle-orm';
import type {
  AppDb,
  githubConnections,
  GithubItemKind,
  GithubItemState,
  kanbanProjects,
} from '@inovamail/db';
import {
  buildGithubItemUrl,
  extractIssueKeysFromText,
  githubIssueLinks,
  githubProjectRepos,
  kanbanIssueActivities,
  kanbanIssues,
  normalizeRepoFullName,
  recordAuditLog,
} from '@inovamail/db';
import type { IssuePriority, IssueStatus, IssueType, UserRecord } from './types.ts';

export interface LinkedIssueSummary {
  id: string;
  issueKey: string;
  title: string;
  status: IssueStatus;
  type: IssueType;
  priority: IssuePriority;
}

export interface UpsertGithubLinkInput {
  repoFullName: string;
  kind: GithubItemKind;
  number: number;
  title: string;
  state?: GithubItemState;
  htmlUrl?: string;
  authorLogin?: string;
  branchName?: string | null;
  issueId?: string | null;
  issueKey?: string | null;
}

interface GithubApiIssueRaw {
  number: number;
  title: string;
  html_url: string;
  state: string;
  user?: { login?: string } | null;
  pull_request?: Record<string, unknown>;
}

interface GithubApiPullRaw {
  number: number;
  title: string;
  html_url: string;
  state: string;
  merged_at?: string | null;
  user?: { login?: string } | null;
  head?: { ref?: string } | null;
}

export function serializeGithubLink(
  row: typeof githubIssueLinks.$inferSelect,
  linkedIssue: LinkedIssueSummary | null,
) {
  return {
    id: row.id,
    projectId: row.projectId,
    issueId: row.issueId,
    linkedIssue,
    repoFullName: row.repoFullName,
    kind: row.kind,
    number: row.number,
    title: row.title,
    htmlUrl: row.htmlUrl,
    state: row.state,
    authorLogin: row.authorLogin,
    branchName: row.branchName,
    syncedAt: row.syncedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function loadLinkedIssueSummaryMap(
  db: AppDb,
  issueIds: ReadonlyArray<string>,
): Promise<Map<string, LinkedIssueSummary>> {
  const uniqueIds = Array.from(new Set(issueIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      id: kanbanIssues.id,
      issueKey: kanbanIssues.issueKey,
      title: kanbanIssues.title,
      status: kanbanIssues.status,
      type: kanbanIssues.type,
      priority: kanbanIssues.priority,
    })
    .from(kanbanIssues)
    .where(inArray(kanbanIssues.id, uniqueIds))
    .all();

  return new Map(rows.map((row) => [row.id, row]));
}

export async function applyAutoStatusFromGithub(options: {
  db: AppDb;
  issue: typeof kanbanIssues.$inferSelect;
  kind: GithubItemKind;
  state: GithubItemState;
  repoFullName: string;
  number: number;
  actorId: string;
}): Promise<IssueStatus | null> {
  const { db, issue, kind, state, repoFullName, number, actorId } = options;
  const now = new Date();

  if (
    kind === 'pull_request' &&
    state === 'open' &&
    (issue.status === 'backlog' || issue.status === 'todo' || issue.status === 'in_progress')
  ) {
    await db
      .update(kanbanIssues)
      .set({ status: 'in_review', updatedAt: now })
      .where(eq(kanbanIssues.id, issue.id));
    await db.insert(kanbanIssueActivities).values({
      id: crypto.randomUUID(),
      issueId: issue.id,
      actorId,
      field: 'github_pr',
      fromValue: issue.status,
      toValue: `in_review (${repoFullName}#${number})`,
      createdAt: now,
    });
    return 'in_review';
  }

  const isCompletedItem =
    (kind === 'pull_request' && state === 'merged') || (kind === 'issue' && state === 'closed');
  if (isCompletedItem && issue.status !== 'done') {
    await db
      .update(kanbanIssues)
      .set({ status: 'done', resolvedAt: now, updatedAt: now })
      .where(eq(kanbanIssues.id, issue.id));
    await db.insert(kanbanIssueActivities).values({
      id: crypto.randomUUID(),
      issueId: issue.id,
      actorId,
      field: 'github_merged',
      fromValue: issue.status,
      toValue: `done (${repoFullName}#${number})`,
      createdAt: now,
    });
    return 'done';
  }

  return null;
}

export async function upsertGithubLinkRecord(options: {
  db: AppDb;
  project: typeof kanbanProjects.$inferSelect;
  actorUser: UserRecord;
  input: UpsertGithubLinkInput;
}): Promise<{
  item: ReturnType<typeof serializeGithubLink>;
  autoLinked: boolean;
  statusUpdated: IssueStatus | null;
}> {
  const { db, project, actorUser, input } = options;
  const repoFullName = normalizeRepoFullName(input.repoFullName);
  if (!repoFullName) {
    throw new Error('Repositório inválido. Use o formato owner/repo.');
  }

  const repoConfig = await db
    .select()
    .from(githubProjectRepos)
    .where(
      and(
        eq(githubProjectRepos.projectId, project.id),
        eq(githubProjectRepos.repoFullName, repoFullName),
      ),
    )
    .get();

  const autoLinkEnabled = repoConfig ? repoConfig.autoLinkByKey : true;
  const autoMoveEnabled = repoConfig ? repoConfig.autoMoveStatus : true;

  const existing = await db
    .select()
    .from(githubIssueLinks)
    .where(
      and(
        eq(githubIssueLinks.projectId, project.id),
        eq(githubIssueLinks.repoFullName, repoFullName),
        eq(githubIssueLinks.kind, input.kind),
        eq(githubIssueLinks.number, input.number),
      ),
    )
    .get();

  let targetIssue: typeof kanbanIssues.$inferSelect | undefined;
  let autoLinked = false;
  let resolvedIssueId: string | null = existing?.issueId ?? null;

  if (input.issueId !== undefined) {
    if (input.issueId === null) {
      resolvedIssueId = null;
    } else {
      targetIssue = await db
        .select()
        .from(kanbanIssues)
        .where(and(eq(kanbanIssues.id, input.issueId), eq(kanbanIssues.projectId, project.id)))
        .get();
      if (!targetIssue) {
        throw new Error('Tarefa do InovaFlow não encontrada neste projeto.');
      }
      resolvedIssueId = targetIssue.id;
    }
  } else if (input.issueKey && input.issueKey.trim().length > 0) {
    targetIssue = await db
      .select()
      .from(kanbanIssues)
      .where(
        and(
          eq(kanbanIssues.issueKey, input.issueKey.trim().toUpperCase()),
          eq(kanbanIssues.projectId, project.id),
        ),
      )
      .get();
    if (!targetIssue) {
      throw new Error(`Tarefa ${input.issueKey.trim().toUpperCase()} não encontrada no projeto.`);
    }
    resolvedIssueId = targetIssue.id;
  } else if (!resolvedIssueId && autoLinkEnabled) {
    const candidateKeys = extractIssueKeysFromText(
      `${input.title} ${input.branchName ?? ''}`,
      project.key,
    );
    if (candidateKeys.length > 0) {
      const matched = await db
        .select()
        .from(kanbanIssues)
        .where(
          and(
            eq(kanbanIssues.projectId, project.id),
            inArray(kanbanIssues.issueKey, candidateKeys),
          ),
        )
        .get();
      if (matched) {
        targetIssue = matched;
        resolvedIssueId = matched.id;
        autoLinked = true;
      }
    }
  }

  if (!targetIssue && resolvedIssueId) {
    targetIssue = await db
      .select()
      .from(kanbanIssues)
      .where(and(eq(kanbanIssues.id, resolvedIssueId), eq(kanbanIssues.projectId, project.id)))
      .get();
  }

  const now = new Date();
  const state: GithubItemState = input.state ?? existing?.state ?? 'open';
  const htmlUrl =
    input.htmlUrl?.trim() || buildGithubItemUrl(repoFullName, input.kind, input.number);
  const authorLogin = input.authorLogin?.trim() ?? existing?.authorLogin ?? '';
  const branchName =
    input.branchName !== undefined ? input.branchName : (existing?.branchName ?? null);
  const linkId = existing?.id ?? crypto.randomUUID();

  await db
    .insert(githubIssueLinks)
    .values({
      id: linkId,
      projectId: project.id,
      issueId: resolvedIssueId,
      repoFullName,
      kind: input.kind,
      number: input.number,
      title: input.title.trim(),
      htmlUrl,
      state,
      authorLogin,
      branchName,
      syncedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        githubIssueLinks.projectId,
        githubIssueLinks.repoFullName,
        githubIssueLinks.kind,
        githubIssueLinks.number,
      ],
      set: {
        issueId: resolvedIssueId,
        title: input.title.trim(),
        htmlUrl,
        state,
        authorLogin,
        branchName,
        syncedAt: now,
        updatedAt: now,
      },
    });

  let statusUpdated: IssueStatus | null = null;
  if (targetIssue && autoMoveEnabled) {
    statusUpdated = await applyAutoStatusFromGithub({
      db,
      issue: targetIssue,
      kind: input.kind,
      state,
      repoFullName,
      number: input.number,
      actorId: actorUser.id,
    });
  }

  const saved = await db
    .select()
    .from(githubIssueLinks)
    .where(eq(githubIssueLinks.id, linkId))
    .get();

  const refreshedIssue = resolvedIssueId
    ? await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, resolvedIssueId)).get()
    : undefined;

  const issueSummary: LinkedIssueSummary | null = refreshedIssue
    ? {
        id: refreshedIssue.id,
        issueKey: refreshedIssue.issueKey,
        title: refreshedIssue.title,
        status: refreshedIssue.status,
        type: refreshedIssue.type,
        priority: refreshedIssue.priority,
      }
    : null;

  return {
    item: serializeGithubLink(
      saved ?? {
        id: linkId,
        projectId: project.id,
        issueId: resolvedIssueId,
        repoFullName,
        kind: input.kind,
        number: input.number,
        title: input.title.trim(),
        htmlUrl,
        state,
        authorLogin,
        branchName,
        syncedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      issueSummary,
    ),
    autoLinked,
    statusUpdated,
  };
}

export async function createFlowIssueFromGithubLink(options: {
  db: AppDb;
  d1: D1Database;
  project: typeof kanbanProjects.$inferSelect;
  link: typeof githubIssueLinks.$inferSelect;
  actorUser: UserRecord;
  type?: IssueType;
  priority?: IssuePriority;
  auditContext: { ipAddress: string | null; userAgent: string | null };
}) {
  const { db, d1, project, link, actorUser, auditContext } = options;
  const now = new Date();
  const nowMs = now.getTime();
  const counterRow = await d1
    .prepare(
      'UPDATE kanban_projects SET issue_counter = issue_counter + 1, updated_at = ? WHERE id = ? RETURNING issue_counter',
    )
    .bind(nowMs, project.id)
    .first<{ issue_counter: number }>();

  if (!counterRow) {
    throw new Error('Falha ao reservar número da tarefa.');
  }

  const issueNumber = Number(counterRow.issue_counter);
  const issueKey = `${project.key}-${issueNumber}`;
  const issueId = crypto.randomUUID();
  const initialStatus: IssueStatus =
    link.kind === 'pull_request' && link.state === 'open'
      ? 'in_review'
      : link.state === 'merged' || link.state === 'closed'
        ? 'done'
        : 'todo';
  const issueType: IssueType = options.type ?? 'task';
  const issuePriority: IssuePriority = options.priority ?? 'medium';
  const resolvedAtMs = initialStatus === 'done' ? nowMs : null;
  const description = [
    `Importado do GitHub (${link.repoFullName}#${link.number})`,
    `Link: ${link.htmlUrl}`,
    link.branchName ? `Branch: ${link.branchName}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  await d1.batch([
    d1
      .prepare(
        'INSERT INTO kanban_issues (id, project_id, sprint_id, parent_id, issue_number, issue_key, title, description, type, status, priority, story_points, assignee_id, reporter_id, labels_json, due_date, position, resolved_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        issueId,
        project.id,
        null,
        null,
        issueNumber,
        issueKey,
        link.title,
        description,
        issueType,
        initialStatus,
        issuePriority,
        null,
        null,
        actorUser.id,
        JSON.stringify(['github']),
        null,
        issueNumber,
        resolvedAtMs,
        nowMs,
        nowMs,
      ),
    d1
      .prepare(
        'INSERT INTO kanban_issue_activities (id, issue_id, actor_id, field, from_value, to_value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(crypto.randomUUID(), issueId, actorUser.id, 'created', null, issueKey, nowMs),
    d1
      .prepare('UPDATE github_issue_links SET issue_id = ?, updated_at = ? WHERE id = ?')
      .bind(issueId, nowMs, link.id),
  ]);

  await recordAuditLog(db, {
    actorUserId: actorUser.id,
    actorEmail: actorUser.email,
    action: 'kanban.issue.create',
    targetType: 'kanban_issue',
    targetId: issueId,
    status: 'success',
    metadata: {
      projectId: project.id,
      issueKey,
      githubLinkId: link.id,
      repoFullName: link.repoFullName,
      githubNumber: link.number,
    },
    ...auditContext,
  });

  const [createdIssue, updatedLink] = await Promise.all([
    db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get(),
    db.select().from(githubIssueLinks).where(eq(githubIssueLinks.id, link.id)).get(),
  ]);

  const issueSummary: LinkedIssueSummary = {
    id: issueId,
    issueKey,
    title: createdIssue?.title ?? link.title,
    status: createdIssue?.status ?? initialStatus,
    type: createdIssue?.type ?? issueType,
    priority: createdIssue?.priority ?? issuePriority,
  };

  return {
    issue: {
      id: issueId,
      projectId: project.id,
      issueNumber,
      issueKey,
      title: createdIssue?.title ?? link.title,
      status: createdIssue?.status ?? initialStatus,
      type: createdIssue?.type ?? issueType,
      priority: createdIssue?.priority ?? issuePriority,
    },
    item: serializeGithubLink(updatedLink ?? { ...link, issueId }, issueSummary),
  };
}

export async function fetchGithubItemsFromApi(options: {
  connection: typeof githubConnections.$inferSelect;
  repoFullName: string;
}): Promise<UpsertGithubLinkInput[]> {
  const { connection, repoFullName } = options;
  const baseUrl = connection.apiBaseUrl.replace(/\/+$/, '');
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${connection.accessToken}`,
    'User-Agent': 'InovaFlow-Worker',
  };

  const [issuesRes, pullsRes] = await Promise.all([
    fetch(`${baseUrl}/repos/${repoFullName}/issues?state=all&per_page=30`, { headers }),
    fetch(`${baseUrl}/repos/${repoFullName}/pulls?state=all&per_page=30`, { headers }),
  ]);

  if (!issuesRes.ok) {
    throw new Error(`Falha ao consultar issues de ${repoFullName} (HTTP ${issuesRes.status}).`);
  }
  if (!pullsRes.ok) {
    throw new Error(`Falha ao consultar PRs de ${repoFullName} (HTTP ${pullsRes.status}).`);
  }

  const issuesRaw = await issuesRes.json<GithubApiIssueRaw[]>();
  const pullsRaw = await pullsRes.json<GithubApiPullRaw[]>();

  const collected: UpsertGithubLinkInput[] = [];

  for (const item of issuesRaw) {
    if (item.pull_request) continue;
    collected.push({
      repoFullName,
      kind: 'issue',
      number: item.number,
      title: item.title,
      state: item.state === 'closed' ? 'closed' : 'open',
      htmlUrl: item.html_url,
      authorLogin: item.user?.login ?? '',
      branchName: null,
    });
  }

  for (const pr of pullsRaw) {
    const prState: GithubItemState = pr.merged_at
      ? 'merged'
      : pr.state === 'closed'
        ? 'closed'
        : 'open';
    collected.push({
      repoFullName,
      kind: 'pull_request',
      number: pr.number,
      title: pr.title,
      state: prState,
      htmlUrl: pr.html_url,
      authorLogin: pr.user?.login ?? '',
      branchName: pr.head?.ref ?? null,
    });
  }

  return collected;
}
