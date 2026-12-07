import { and, asc, desc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AiConnectorScope, AppDb } from '@inovamail/db';
import {
  calendars,
  createDb,
  docPageRevisions,
  docPages,
  docSpaceMembers,
  docSpaces,
  events,
  files,
  folders,
  githubIssueLinks,
  githubProjectRepos,
  hasConnectorScope,
  kanbanColumns,
  kanbanIssueActivities,
  kanbanIssueComments,
  kanbanIssues,
  kanbanProjectMembers,
  kanbanProjects,
  kanbanSprints,
  mailboxMembers,
  mailboxes,
  messages,
  recordAuditLog,
  users,
} from '@inovamail/db';
import {
  appendProjectToRestrictedConnector,
  DEFAULT_KANBAN_COLUMNS,
  hasCycleInIssueTree,
  parseLabelsJson,
  resolveProjectAccess,
  serializeUserSummary,
} from './access.ts';
import { getRequestAuditContext } from './authMiddleware.ts';
import {
  createFlowIssueFromGithubLink,
  loadLinkedIssueSummaryMap,
  serializeGithubLink,
  upsertGithubLinkRecord,
} from './githubService.ts';
import type { McpToolDefinition } from './mcp-docs-spaces.ts';
import { DOCS_SPACE_MCP_TOOLS, executeDocsSpaceTool } from './mcp-docs-spaces.ts';
import { parseIssueSearchQuery, parseYouTrackCommand } from './queryParser.ts';
import type {
  AiConnectorContext,
  HonoAppContext,
  IssuePriority,
  IssueStatus,
  IssueType,
  UserRecord,
} from './types.ts';

const MCP_PROTOCOL_VERSION = '2024-11-05';

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type, Authorization, X-Inova-Ai-Key, Mcp-Session-Id',
};

const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
});

const MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: 'kanban_list_projects',
    description: 'Lista os projetos de aplicações disponíveis no InovaFlow.',
    requiredScope: 'kanban:read',
    inputSchema: {
      type: 'object',
      properties: {
        includeColumns: { type: 'boolean' },
        includeSprints: { type: 'boolean' },
      },
    },
  },
  {
    name: 'kanban_create_project',
    description: 'Cria um novo projeto no InovaFlow com colunas padrão para uma aplicação.',
    requiredScope: 'kanban:write',
    inputSchema: {
      type: 'object',
      required: ['key', 'name'],
      properties: {
        key: { type: 'string', description: 'Chave curta maiúscula (ex.: APP, API).' },
        name: { type: 'string' },
        description: { type: 'string' },
        boardType: { type: 'string', enum: ['scrum', 'kanban'] },
        tone: { type: 'string', enum: ['primary', 'secondary', 'accent', 'success', 'warning'] },
      },
    },
  },
  {
    name: 'kanban_list_issues',
    description: 'Lista ou busca issues de um projeto no InovaFlow (aceita query estilo YouTrack).',
    requiredScope: 'kanban:read',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        projectKey: { type: 'string' },
        query: { type: 'string' },
        status: {
          type: 'string',
          enum: ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'],
        },
        priority: {
          type: 'string',
          enum: ['lowest', 'low', 'medium', 'high', 'critical'],
        },
        type: { type: 'string', enum: ['epic', 'story', 'task', 'bug', 'subtask'] },
        sprintId: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'kanban_get_issue',
    description: 'Busca detalhes completos, subtarefas, comentários e atividades de uma issue.',
    requiredScope: 'kanban:read',
    inputSchema: {
      type: 'object',
      properties: {
        issueId: { type: 'string' },
        issueKey: { type: 'string' },
      },
    },
  },
  {
    name: 'kanban_create_issue',
    description: 'Cria uma nova tarefa, bug, história, épico ou subtarefa no InovaFlow.',
    requiredScope: 'kanban:write',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        projectId: { type: 'string' },
        projectKey: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        type: { type: 'string', enum: ['epic', 'story', 'task', 'bug', 'subtask'] },
        status: {
          type: 'string',
          enum: ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'],
        },
        priority: {
          type: 'string',
          enum: ['lowest', 'low', 'medium', 'high', 'critical'],
        },
        storyPoints: { type: ['number', 'null'] },
        labels: { type: 'array', items: { type: 'string' } },
        assigneeId: { type: ['string', 'null'] },
        assigneeEmail: { type: ['string', 'null'] },
        assignToSelf: { type: 'boolean' },
        sprintId: { type: ['string', 'null'] },
        parentId: { type: ['string', 'null'] },
        parentIssueKey: { type: ['string', 'null'] },
      },
    },
  },
  {
    name: 'kanban_update_issue',
    description: 'Atualiza campos de uma issue ou aplica um comando rápido estilo YouTrack.',
    requiredScope: 'kanban:write',
    inputSchema: {
      type: 'object',
      properties: {
        issueId: { type: 'string' },
        issueKey: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        status: {
          type: 'string',
          enum: ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'],
        },
        priority: {
          type: 'string',
          enum: ['lowest', 'low', 'medium', 'high', 'critical'],
        },
        type: { type: 'string', enum: ['epic', 'story', 'task', 'bug', 'subtask'] },
        storyPoints: { type: ['number', 'null'] },
        assigneeId: { type: ['string', 'null'] },
        assignToSelf: { type: 'boolean' },
        sprintId: { type: ['string', 'null'] },
        labels: { type: 'array', items: { type: 'string' } },
        command: { type: 'string' },
      },
    },
  },
  {
    name: 'kanban_add_comment',
    description: 'Adiciona um comentário em uma issue do InovaFlow.',
    requiredScope: 'kanban:write',
    inputSchema: {
      type: 'object',
      required: ['body'],
      properties: {
        issueId: { type: 'string' },
        issueKey: { type: 'string' },
        body: { type: 'string' },
      },
    },
  },
  {
    name: 'kanban_manage_sprints',
    description: 'Lista, cria, inicia ou conclui sprints de um projeto no InovaFlow.',
    requiredScope: 'kanban:read',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'create', 'start', 'complete'] },
        projectId: { type: 'string' },
        projectKey: { type: 'string' },
        sprintId: { type: 'string' },
        name: { type: 'string' },
        goal: { type: 'string' },
        startsAt: { type: 'string' },
        endsAt: { type: 'string' },
        rolloverSprintId: { type: ['string', 'null'] },
      },
    },
  },
  {
    name: 'github_list_project_items',
    description:
      'Lista repositórios vinculados e Issues/Pull Requests do GitHub associados a um projeto do InovaFlow.',
    requiredScope: 'kanban:read',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        projectKey: { type: 'string' },
        kind: { type: 'string', enum: ['issue', 'pull_request'] },
        state: { type: 'string', enum: ['open', 'closed', 'merged'] },
      },
    },
  },
  {
    name: 'github_link_issue_or_pr',
    description:
      'Registra ou vincula uma Issue/PR do GitHub a uma tarefa do InovaFlow (com auto-link por KEY-N e auto-status).',
    requiredScope: 'kanban:write',
    inputSchema: {
      type: 'object',
      required: ['repoFullName', 'kind', 'number', 'title'],
      properties: {
        projectId: { type: 'string' },
        projectKey: { type: 'string' },
        repoFullName: { type: 'string' },
        kind: { type: 'string', enum: ['issue', 'pull_request'] },
        number: { type: 'number' },
        title: { type: 'string' },
        state: { type: 'string', enum: ['open', 'closed', 'merged'] },
        htmlUrl: { type: 'string' },
        authorLogin: { type: 'string' },
        branchName: { type: ['string', 'null'] },
        issueId: { type: ['string', 'null'] },
        issueKey: { type: ['string', 'null'] },
      },
    },
  },
  {
    name: 'github_create_flow_issue_from_github',
    description:
      'Cria uma tarefa KEY-N no InovaFlow a partir de uma Issue ou PR do GitHub já registrado.',
    requiredScope: 'kanban:write',
    inputSchema: {
      type: 'object',
      required: ['linkId'],
      properties: {
        linkId: { type: 'string' },
        type: { type: 'string', enum: ['epic', 'story', 'task', 'bug', 'subtask'] },
        priority: { type: 'string', enum: ['lowest', 'low', 'medium', 'high', 'critical'] },
      },
    },
  },
  ...DOCS_SPACE_MCP_TOOLS,
  {
    name: 'docs_list_pages',
    description: 'Lista espaços e páginas acessíveis do InovaAtlas.',
    requiredScope: 'docs:read',
    inputSchema: {
      type: 'object',
      properties: {
        spaceKey: { type: 'string' },
        query: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'docs_upsert_page',
    description: 'Cria ou atualiza uma página Markdown no InovaAtlas com versionamento.',
    requiredScope: 'docs:write',
    inputSchema: {
      type: 'object',
      required: ['spaceKey', 'title', 'contentMarkdown'],
      properties: {
        spaceKey: { type: 'string' },
        pageId: { type: 'string' },
        title: { type: 'string' },
        contentMarkdown: { type: 'string' },
        status: { type: 'string', enum: ['draft', 'published'] },
        labels: { type: 'array', items: { type: 'string' } },
        changeSummary: { type: 'string' },
      },
    },
  },
  {
    name: 'mail_list_threads',
    description: 'Consulta mensagens recentes das caixas de e-mail vinculadas à conta.',
    requiredScope: 'mail:read',
    inputSchema: {
      type: 'object',
      properties: {
        folder: {
          type: 'string',
          enum: ['inbox', 'snoozed', 'sent', 'drafts', 'archive', 'spam', 'trash'],
        },
        query: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'calendar_list_events',
    description: 'Lista eventos da agenda da conta vinculada.',
    requiredScope: 'calendar:read',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string' },
        to: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'calendar_create_event',
    description: 'Cria um evento na agenda da conta vinculada.',
    requiredScope: 'calendar:write',
    inputSchema: {
      type: 'object',
      required: ['title', 'startsAt', 'endsAt'],
      properties: {
        title: { type: 'string' },
        startsAt: { type: 'string' },
        endsAt: { type: 'string' },
        description: { type: 'string' },
        location: { type: 'string' },
        meetingUrl: { type: 'string' },
        isAllDay: { type: 'boolean' },
        calendarId: { type: 'string' },
      },
    },
  },
  {
    name: 'drive_list_files',
    description: 'Lista arquivos e pastas do InovaDrive da conta vinculada.',
    requiredScope: 'drive:read',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: ['string', 'null'] },
        query: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
];

function isScopeAllowed(
  aiConnector: AiConnectorContext | null | undefined,
  enabledFeatures: ReadonlyArray<string>,
  requiredScope: AiConnectorScope,
): boolean {
  if (aiConnector) {
    return hasConnectorScope(aiConnector.scopes, requiredScope);
  }
  const featureKey = requiredScope.split(':')[0] ?? '';
  return enabledFeatures.includes(featureKey);
}

function isToolAllowed(params: {
  aiConnector: AiConnectorContext | null | undefined;
  enabledFeatures: ReadonlyArray<string>;
  currentUser: UserRecord;
  tool: McpToolDefinition;
}): boolean {
  if (params.tool.requiresAdmin && params.currentUser.role !== 'admin') {
    return false;
  }
  return isScopeAllowed(params.aiConnector, params.enabledFeatures, params.tool.requiredScope);
}

function slugifyDocTitle(title: string): string {
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized.slice(0, 64) || 'pagina';
}

function buildDocExcerpt(markdown: string): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~|>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= 180) return plain;
  return `${plain.slice(0, 177).trimEnd()}...`;
}

function jsonRpcResult(id: string | number | null, result: unknown): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id,
      result,
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        ...CORS_HEADERS,
      },
    },
  );
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  status = 200,
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id,
      error: { code, message },
    }),
    {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        ...CORS_HEADERS,
      },
    },
  );
}

function toolSuccess(payload: unknown) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function toolError(message: string) {
  return {
    content: [
      {
        type: 'text',
        text: message,
      },
    ],
    isError: true,
  };
}

async function resolveProjectForMcp(
  db: AppDb,
  args: Record<string, unknown>,
  currentUser: UserRecord,
  aiConnector: AiConnectorContext | null | undefined,
) {
  const projectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  const projectKey =
    typeof args.projectKey === 'string' ? args.projectKey.trim().toUpperCase() : '';

  if (projectId) {
    return resolveProjectAccess(db, projectId, currentUser, aiConnector);
  }
  if (projectKey) {
    const project = await db
      .select({ id: kanbanProjects.id })
      .from(kanbanProjects)
      .where(eq(kanbanProjects.key, projectKey))
      .get();
    if (!project) return null;
    return resolveProjectAccess(db, project.id, currentUser, aiConnector);
  }
  return null;
}

async function resolveIssueForMcp(
  db: AppDb,
  args: Record<string, unknown>,
  currentUser: UserRecord,
  aiConnector: AiConnectorContext | null | undefined,
) {
  const issueId = typeof args.issueId === 'string' ? args.issueId.trim() : '';
  const issueKey = typeof args.issueKey === 'string' ? args.issueKey.trim().toUpperCase() : '';

  const issue = issueId
    ? await db.select().from(kanbanIssues).where(eq(kanbanIssues.id, issueId)).get()
    : issueKey
      ? await db.select().from(kanbanIssues).where(eq(kanbanIssues.issueKey, issueKey)).get()
      : undefined;

  if (!issue) return null;
  const access = await resolveProjectAccess(db, issue.projectId, currentUser, aiConnector);
  if (!access) return null;
  return { issue, access };
}

export function createMcpRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/mcp', (c) => {
    const currentUser = c.get('currentUser');
    const aiConnector = c.get('aiConnector') ?? null;
    const enabledFeatures = c.get('enabledFeatures');
    const tools = MCP_TOOLS.filter((tool) =>
      isToolAllowed({ aiConnector, enabledFeatures, currentUser, tool }),
    ).map((tool) => ({
      name: tool.name,
      description: tool.description,
      requiredScope: tool.requiredScope,
    }));

    return c.json(
      {
        name: 'inova-workspace-mcp',
        version: '1.0.0',
        protocolVersion: MCP_PROTOCOL_VERSION,
        connector: aiConnector,
        user: serializeUserSummary(currentUser),
        tools,
      },
      200,
      CORS_HEADERS,
    );
  });

  router.post('/mcp', async (c) => {
    const rawBody: unknown = await c.req.json().catch(() => null);
    const parsed = jsonRpcRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonRpcError(null, -32600, 'Requisição JSON-RPC 2.0 inválida.', 400);
    }

    const request = parsed.data;
    const reqId = request.id ?? null;
    const isNotification = request.id === undefined;

    if (request.method === 'initialize') {
      return jsonRpcResult(reqId, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: 'inova-workspace-mcp',
          version: '1.0.0',
        },
      });
    }

    if (request.method === 'notifications/initialized') {
      if (isNotification) {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }
      return jsonRpcResult(reqId, {});
    }

    if (request.method === 'ping') {
      return jsonRpcResult(reqId, {});
    }

    const currentUser = c.get('currentUser');
    const aiConnector = c.get('aiConnector') ?? null;
    const enabledFeatures = c.get('enabledFeatures');

    if (request.method === 'tools/list') {
      const tools = MCP_TOOLS.filter((tool) =>
        isToolAllowed({ aiConnector, enabledFeatures, currentUser, tool }),
      ).map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));
      return jsonRpcResult(reqId, { tools });
    }

    if (request.method !== 'tools/call') {
      return jsonRpcError(reqId, -32601, `Método MCP não suportado: ${request.method}`);
    }

    const params = request.params ?? {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};

    const toolDef = MCP_TOOLS.find((t) => t.name === toolName);
    if (!toolDef) {
      return jsonRpcError(reqId, -32602, `Ferramenta MCP desconhecida: ${toolName}`);
    }

    if (toolDef.requiresAdmin && currentUser.role !== 'admin') {
      return jsonRpcResult(
        reqId,
        toolError('Permissão de administrador necessária para gerenciar espaços no InovaAtlas.'),
      );
    }

    const effectiveScope: AiConnectorScope =
      toolName === 'kanban_manage_sprints' && args.action !== 'list'
        ? 'kanban:write'
        : toolName === 'docs_manage_space_members' && args.action !== 'list'
          ? 'docs:write'
          : toolDef.requiredScope;

    if (!isScopeAllowed(aiConnector, enabledFeatures, effectiveScope)) {
      return jsonRpcResult(
        reqId,
        toolError(`Escopo insuficiente (${effectiveScope}) no conector de IA.`),
      );
    }

    const db = createDb(c.env.DB);
    const auditContext = getRequestAuditContext(c.req.raw.headers);

    if (toolName === 'kanban_list_projects') {
      const includeColumns = Boolean(args.includeColumns);
      const includeSprints = Boolean(args.includeSprints);
      const [allProjects, allMembers, allColumns, allSprints] = await Promise.all([
        db.select().from(kanbanProjects).orderBy(asc(kanbanProjects.name)).all(),
        db.select().from(kanbanProjectMembers).all(),
        includeColumns
          ? db.select().from(kanbanColumns).orderBy(asc(kanbanColumns.position)).all()
          : Promise.resolve([]),
        includeSprints ? db.select().from(kanbanSprints).all() : Promise.resolve([]),
      ]);

      const membersByProject = new Map<string, Array<typeof kanbanProjectMembers.$inferSelect>>();
      for (const m of allMembers) {
        const list = membersByProject.get(m.projectId) ?? [];
        list.push(m);
        membersByProject.set(m.projectId, list);
      }

      const visible = allProjects.filter((proj) => {
        if (
          aiConnector &&
          aiConnector.projectIds.length > 0 &&
          !aiConnector.projectIds.includes(proj.id)
        ) {
          return false;
        }
        if (aiConnector?.mode === 'user' && currentUser.role !== 'admin') {
          const members = membersByProject.get(proj.id) ?? [];
          return (
            proj.leadUserId === currentUser.id || members.some((m) => m.userId === currentUser.id)
          );
        }
        return true;
      });

      return jsonRpcResult(
        reqId,
        toolSuccess({
          projects: visible.map((proj) => ({
            id: proj.id,
            key: proj.key,
            name: proj.name,
            description: proj.description,
            boardType: proj.boardType,
            issueCounter: proj.issueCounter,
            leadUserId: proj.leadUserId,
            ...(includeColumns
              ? {
                  columns: allColumns
                    .filter((col) => col.projectId === proj.id)
                    .map((col) => ({
                      id: col.id,
                      statusKey: col.statusKey,
                      name: col.name,
                      wipLimit: col.wipLimit,
                    })),
                }
              : {}),
            ...(includeSprints
              ? {
                  sprints: allSprints
                    .filter((sp) => sp.projectId === proj.id)
                    .map((sp) => ({
                      id: sp.id,
                      name: sp.name,
                      status: sp.status,
                      goal: sp.goal,
                    })),
                }
              : {}),
          })),
        }),
      );
    }

    if (toolName === 'kanban_create_project') {
      const schema = z.object({
        key: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z][A-Z0-9]{1,9}$/),
        name: z.string().trim().min(1).max(100),
        description: z.string().trim().max(400).optional(),
        boardType: z.enum(['scrum', 'kanban']).optional(),
        tone: z.enum(['primary', 'secondary', 'accent', 'success', 'warning']).optional(),
      });
      const parsedArgs = schema.safeParse(args);
      if (!parsedArgs.success) {
        return jsonRpcResult(reqId, toolError('Parâmetros inválidos para criação de projeto.'));
      }

      const existing = await db
        .select({ id: kanbanProjects.id })
        .from(kanbanProjects)
        .where(eq(kanbanProjects.key, parsedArgs.data.key))
        .get();
      if (existing) {
        return jsonRpcResult(reqId, toolError('Já existe um projeto com esta chave.'));
      }

      const now = new Date();
      const nowMs = now.getTime();
      const projectId = crypto.randomUUID();
      const boardType = parsedArgs.data.boardType ?? 'kanban';
      const tone = parsedArgs.data.tone ?? 'primary';
      const description = parsedArgs.data.description ?? '';

      const columnRecords = DEFAULT_KANBAN_COLUMNS.map((col) => ({
        id: crypto.randomUUID(),
        projectId,
        statusKey: col.statusKey,
        name: col.name,
        tone: col.tone,
        wipLimit: col.wipLimit,
        position: col.position,
      }));

      await c.env.DB.batch([
        c.env.DB.prepare(
          'INSERT INTO kanban_projects (id, key, name, description, icon, tone, board_type, issue_counter, lead_user_id, archived_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          projectId,
          parsedArgs.data.key,
          parsedArgs.data.name,
          description,
          'Kanban',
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
        ).bind(crypto.randomUUID(), projectId, currentUser.id, 'lead', nowMs),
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
      ]);

      await appendProjectToRestrictedConnector(db, aiConnector, projectId);

      await recordAuditLog(db, {
        actorUserId: currentUser.id,
        actorEmail: currentUser.email,
        action: 'kanban.project.create',
        targetType: 'kanban_project',
        targetId: projectId,
        status: 'success',
        metadata: {
          key: parsedArgs.data.key,
          name: parsedArgs.data.name,
          boardType,
          connectorId: aiConnector?.id ?? null,
        },
        ...auditContext,
      });

      return jsonRpcResult(
        reqId,
        toolSuccess({
          project: {
            id: projectId,
            key: parsedArgs.data.key,
            name: parsedArgs.data.name,
            description,
            boardType,
            leadUserId: currentUser.id,
            columns: columnRecords,
          },
        }),
      );
    }

    if (toolName === 'kanban_list_issues') {
      const access = await resolveProjectForMcp(db, args, currentUser, aiConnector);
      if (!access) {
        return jsonRpcResult(reqId, toolError('Projeto não encontrado ou sem permissão.'));
      }

      const rawQuery = typeof args.query === 'string' ? args.query : '';
      const parsedQuery = parseIssueSearchQuery(rawQuery);
      const statusFilter = typeof args.status === 'string' ? args.status : '';
      const priorityFilter = typeof args.priority === 'string' ? args.priority : '';
      const typeFilter = typeof args.type === 'string' ? args.type : '';
      const sprintFilter = typeof args.sprintId === 'string' ? args.sprintId : '';
      const limit =
        typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 100) : 50;

      const [projectIssues, projectSprints] = await Promise.all([
        db
          .select()
          .from(kanbanIssues)
          .where(eq(kanbanIssues.projectId, access.project.id))
          .orderBy(asc(kanbanIssues.position), desc(kanbanIssues.updatedAt))
          .all(),
        db.select().from(kanbanSprints).where(eq(kanbanSprints.projectId, access.project.id)).all(),
      ]);
      const activeSprint = projectSprints.find((s) => s.status === 'active') ?? null;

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

      const filtered = projectIssues
        .filter((issue) => {
          if (statusFilter && issue.status !== statusFilter) return false;
          if (priorityFilter && issue.priority !== priorityFilter) return false;
          if (typeFilter && issue.type !== typeFilter) return false;
          if (sprintFilter && issue.sprintId !== sprintFilter) return false;
          if (parsedQuery.statuses.length > 0 && !parsedQuery.statuses.includes(issue.status)) {
            return false;
          }
          if (
            parsedQuery.priorities.length > 0 &&
            !parsedQuery.priorities.includes(issue.priority)
          ) {
            return false;
          }
          if (parsedQuery.types.length > 0 && !parsedQuery.types.includes(issue.type)) {
            return false;
          }
          if (parsedQuery.sprintFilter === 'backlog' && issue.sprintId !== null) return false;
          if (
            parsedQuery.sprintFilter === 'active' &&
            (!activeSprint || issue.sprintId !== activeSprint.id)
          ) {
            return false;
          }
          const labels = parseLabelsJson(issue.labelsJson).map((item) => item.toLowerCase());
          if (parsedQuery.labels.some((lbl) => !labels.includes(lbl))) return false;
          if (parsedQuery.textTerms.length > 0) {
            const haystack =
              `${issue.issueKey} ${issue.title} ${issue.description} ${labels.join(' ')}`.toLowerCase();
            if (parsedQuery.textTerms.some((term) => !haystack.includes(term))) return false;
          }
          return true;
        })
        .slice(0, limit);

      return jsonRpcResult(
        reqId,
        toolSuccess({
          project: {
            id: access.project.id,
            key: access.project.key,
            name: access.project.name,
          },
          issues: filtered.map((issue) => ({
            id: issue.id,
            issueKey: issue.issueKey,
            title: issue.title,
            description: issue.description,
            type: issue.type,
            status: issue.status,
            priority: issue.priority,
            storyPoints: issue.storyPoints,
            labels: parseLabelsJson(issue.labelsJson),
            assignee: issue.assigneeId ? (usersMap.get(issue.assigneeId) ?? null) : null,
            reporter: usersMap.get(issue.reporterId) ?? null,
            sprintId: issue.sprintId,
            parentId: issue.parentId,
            createdAt: issue.createdAt.toISOString(),
            updatedAt: issue.updatedAt.toISOString(),
          })),
        }),
      );
    }

    if (toolName === 'kanban_get_issue') {
      const resolved = await resolveIssueForMcp(db, args, currentUser, aiConnector);
      if (!resolved) {
        return jsonRpcResult(reqId, toolError('Issue não encontrada ou sem permissão.'));
      }
      const { issue } = resolved;
      const [subtasks, comments, activities] = await Promise.all([
        db.select().from(kanbanIssues).where(eq(kanbanIssues.parentId, issue.id)).all(),
        db
          .select()
          .from(kanbanIssueComments)
          .where(eq(kanbanIssueComments.issueId, issue.id))
          .orderBy(asc(kanbanIssueComments.createdAt))
          .all(),
        db
          .select()
          .from(kanbanIssueActivities)
          .where(eq(kanbanIssueActivities.issueId, issue.id))
          .orderBy(desc(kanbanIssueActivities.createdAt))
          .limit(20)
          .all(),
      ]);

      const userIds = Array.from(
        new Set([
          issue.reporterId,
          ...(issue.assigneeId ? [issue.assigneeId] : []),
          ...comments.map((cmt) => cmt.authorId),
          ...activities.map((act) => act.actorId),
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

      return jsonRpcResult(
        reqId,
        toolSuccess({
          issue: {
            id: issue.id,
            projectId: issue.projectId,
            issueKey: issue.issueKey,
            title: issue.title,
            description: issue.description,
            type: issue.type,
            status: issue.status,
            priority: issue.priority,
            storyPoints: issue.storyPoints,
            labels: parseLabelsJson(issue.labelsJson),
            assignee: issue.assigneeId ? (usersMap.get(issue.assigneeId) ?? null) : null,
            reporter: usersMap.get(issue.reporterId) ?? null,
            sprintId: issue.sprintId,
            parentId: issue.parentId,
            createdAt: issue.createdAt.toISOString(),
            updatedAt: issue.updatedAt.toISOString(),
          },
          subtasks: subtasks.map((sub) => ({
            id: sub.id,
            issueKey: sub.issueKey,
            title: sub.title,
            status: sub.status,
          })),
          comments: comments.map((cmt) => ({
            id: cmt.id,
            author: usersMap.get(cmt.authorId) ?? null,
            body: cmt.body,
            createdAt: cmt.createdAt.toISOString(),
          })),
          activities: activities.map((act) => ({
            id: act.id,
            actor: usersMap.get(act.actorId) ?? null,
            field: act.field,
            fromValue: act.fromValue,
            toValue: act.toValue,
            createdAt: act.createdAt.toISOString(),
          })),
        }),
      );
    }

    if (toolName === 'kanban_create_issue') {
      const schema = z.object({
        title: z.string().trim().min(1).max(200),
        description: z.string().max(100_000).optional(),
        type: z.enum(['epic', 'story', 'task', 'bug', 'subtask']).optional(),
        status: z
          .enum(['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'])
          .optional(),
        priority: z.enum(['lowest', 'low', 'medium', 'high', 'critical']).optional(),
        storyPoints: z.number().int().min(0).max(100).nullable().optional(),
        labels: z.array(z.string().trim().min(1).max(32)).max(15).optional(),
        assigneeId: z.string().min(1).nullable().optional(),
        assigneeEmail: z.string().email().nullable().optional(),
        assignToSelf: z.boolean().optional(),
        sprintId: z.string().min(1).nullable().optional(),
        parentId: z.string().min(1).nullable().optional(),
        parentIssueKey: z.string().min(1).nullable().optional(),
      });
      const parsedArgs = schema.safeParse(args);
      if (!parsedArgs.success) {
        return jsonRpcResult(reqId, toolError('Parâmetros inválidos para criação de issue.'));
      }

      const access = await resolveProjectForMcp(db, args, currentUser, aiConnector);
      if (!access) {
        return jsonRpcResult(reqId, toolError('Projeto não encontrado ou sem permissão.'));
      }
      if (!access.canEdit) {
        return jsonRpcResult(reqId, toolError('Sem permissão para criar issues neste projeto.'));
      }

      let resolvedParentId = parsedArgs.data.parentId ?? null;
      if (!resolvedParentId && parsedArgs.data.parentIssueKey) {
        const parentRow = await db
          .select({ id: kanbanIssues.id, projectId: kanbanIssues.projectId })
          .from(kanbanIssues)
          .where(eq(kanbanIssues.issueKey, parsedArgs.data.parentIssueKey.trim().toUpperCase()))
          .get();
        if (!parentRow || parentRow.projectId !== access.project.id) {
          return jsonRpcResult(reqId, toolError('Issue pai inválida para este projeto.'));
        }
        resolvedParentId = parentRow.id;
      }

      let resolvedAssigneeId: string | null = parsedArgs.data.assigneeId ?? null;
      if (parsedArgs.data.assignToSelf) {
        resolvedAssigneeId = currentUser.id;
      } else if (parsedArgs.data.assigneeEmail) {
        const assigneeUser = await db
          .select({ id: users.id, status: users.status })
          .from(users)
          .where(eq(users.email, parsedArgs.data.assigneeEmail.trim().toLowerCase()))
          .get();
        if (!assigneeUser || assigneeUser.status === 'disabled') {
          return jsonRpcResult(reqId, toolError('Responsável não encontrado ou desativado.'));
        }
        resolvedAssigneeId = assigneeUser.id;
      } else if (resolvedAssigneeId) {
        const assigneeUser = await db
          .select({ id: users.id, status: users.status })
          .from(users)
          .where(eq(users.id, resolvedAssigneeId))
          .get();
        if (!assigneeUser || assigneeUser.status === 'disabled') {
          return jsonRpcResult(reqId, toolError('Responsável inválido ou desativado.'));
        }
      }

      if (parsedArgs.data.sprintId) {
        const targetSprint = await db
          .select({ id: kanbanSprints.id, projectId: kanbanSprints.projectId })
          .from(kanbanSprints)
          .where(eq(kanbanSprints.id, parsedArgs.data.sprintId))
          .get();
        if (!targetSprint || targetSprint.projectId !== access.project.id) {
          return jsonRpcResult(reqId, toolError('Sprint inválida para este projeto.'));
        }
      }

      const now = new Date();
      const nowMs = now.getTime();
      const counterRow = await c.env.DB.prepare(
        'UPDATE kanban_projects SET issue_counter = issue_counter + 1, updated_at = ? WHERE id = ? RETURNING issue_counter',
      )
        .bind(nowMs, access.project.id)
        .first<{ issue_counter: number }>();

      if (!counterRow) {
        return jsonRpcResult(reqId, toolError('Falha ao reservar número da issue.'));
      }

      const issueNumber = Number(counterRow.issue_counter);
      const issueKey = `${access.project.key}-${issueNumber}`;
      const issueId = crypto.randomUUID();
      const type: IssueType = parsedArgs.data.type ?? 'task';
      const status: IssueStatus = parsedArgs.data.status ?? 'todo';
      const priority: IssuePriority = parsedArgs.data.priority ?? 'medium';
      const labels = Array.from(new Set(parsedArgs.data.labels ?? []));
      const resolvedAtMs = status === 'done' ? nowMs : null;

      await c.env.DB.batch([
        c.env.DB.prepare(
          'INSERT INTO kanban_issues (id, project_id, sprint_id, parent_id, issue_number, issue_key, title, description, type, status, priority, story_points, assignee_id, reporter_id, labels_json, due_date, position, resolved_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          issueId,
          access.project.id,
          parsedArgs.data.sprintId ?? null,
          resolvedParentId,
          issueNumber,
          issueKey,
          parsedArgs.data.title,
          parsedArgs.data.description ?? '',
          type,
          status,
          priority,
          parsedArgs.data.storyPoints ?? null,
          resolvedAssigneeId,
          currentUser.id,
          JSON.stringify(labels),
          null,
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
          projectId: access.project.id,
          issueKey,
          type,
          priority,
          connectorId: aiConnector?.id ?? null,
        },
        ...auditContext,
      });

      return jsonRpcResult(
        reqId,
        toolSuccess({
          issue: {
            id: issueId,
            projectId: access.project.id,
            issueNumber,
            issueKey,
            title: parsedArgs.data.title,
            description: parsedArgs.data.description ?? '',
            type,
            status,
            priority,
            storyPoints: parsedArgs.data.storyPoints ?? null,
            assigneeId: resolvedAssigneeId,
            reporterId: currentUser.id,
            labels,
            createdAt: now.toISOString(),
          },
        }),
      );
    }

    if (toolName === 'kanban_update_issue') {
      const resolved = await resolveIssueForMcp(db, args, currentUser, aiConnector);
      if (!resolved) {
        return jsonRpcResult(reqId, toolError('Issue não encontrada ou sem permissão.'));
      }
      if (!resolved.access.canEdit) {
        return jsonRpcResult(reqId, toolError('Sem permissão para editar issues neste projeto.'));
      }

      const { issue } = resolved;
      let nextStatus: IssueStatus =
        typeof args.status === 'string' ? (args.status as IssueStatus) : issue.status;
      let nextPriority: IssuePriority =
        typeof args.priority === 'string' ? (args.priority as IssuePriority) : issue.priority;
      let nextType: IssueType =
        typeof args.type === 'string' ? (args.type as IssueType) : issue.type;
      let nextPoints: number | null =
        args.storyPoints !== undefined ? (args.storyPoints as number | null) : issue.storyPoints;
      let nextAssigneeId: string | null =
        args.assignToSelf === true
          ? currentUser.id
          : args.assigneeId !== undefined
            ? (args.assigneeId as string | null)
            : issue.assigneeId;
      let nextSprintId: string | null =
        args.sprintId !== undefined ? (args.sprintId as string | null) : issue.sprintId;
      let nextLabels: string[] = Array.isArray(args.labels)
        ? Array.from(
            new Set(args.labels.filter((item): item is string => typeof item === 'string')),
          )
        : parseLabelsJson(issue.labelsJson);
      const nextTitle =
        typeof args.title === 'string' && args.title.trim().length > 0
          ? args.title.trim()
          : issue.title;
      const nextDescription =
        typeof args.description === 'string' ? args.description : issue.description;

      if (typeof args.command === 'string' && args.command.trim().length > 0) {
        const parsedCommand = parseYouTrackCommand(args.command);
        if (!parsedCommand.ok) {
          return jsonRpcResult(reqId, toolError(parsedCommand.error));
        }
        const patch = parsedCommand.patch;
        if (patch.status) nextStatus = patch.status;
        if (patch.priority) nextPriority = patch.priority;
        if (patch.type) nextType = patch.type;
        if (patch.storyPoints !== undefined) nextPoints = patch.storyPoints;
        if (patch.assigneeTarget === 'me') {
          nextAssigneeId = currentUser.id;
        } else if (patch.assigneeTarget === 'unassigned') {
          nextAssigneeId = null;
        } else if (patch.assigneeTarget) {
          const term = patch.assigneeTarget.toLowerCase();
          const activeUsers = await db
            .select({ id: users.id, email: users.email })
            .from(users)
            .where(ne(users.status, 'disabled'))
            .all();
          const matchedUser = activeUsers.find(
            (u) => u.email.toLowerCase() === term || u.email.toLowerCase().startsWith(term),
          );
          if (!matchedUser) {
            return jsonRpcResult(
              reqId,
              toolError(`Usuário não encontrado para "${patch.assigneeTarget}".`),
            );
          }
          nextAssigneeId = matchedUser.id;
        }
        if (patch.sprintTarget === 'backlog') {
          nextSprintId = null;
        } else if (patch.sprintTarget === 'active') {
          const activeSprint = await db
            .select()
            .from(kanbanSprints)
            .where(
              and(eq(kanbanSprints.projectId, issue.projectId), eq(kanbanSprints.status, 'active')),
            )
            .get();
          if (!activeSprint) {
            return jsonRpcResult(reqId, toolError('Nenhuma sprint ativa encontrada.'));
          }
          nextSprintId = activeSprint.id;
        }
        const removeSet = new Set(patch.removeLabels.map((item) => item.toLowerCase()));
        nextLabels = Array.from(
          new Set([
            ...nextLabels.filter((lbl) => !removeSet.has(lbl.toLowerCase())),
            ...patch.addLabels,
          ]),
        );
      }

      if (typeof args.parentId === 'string' && args.parentId !== issue.parentId) {
        const cyclic = await hasCycleInIssueTree(db, issue.projectId, issue.id, args.parentId);
        if (cyclic) {
          return jsonRpcResult(reqId, toolError('Ciclo hierárquico detectado entre issues.'));
        }
      }

      const now = new Date();
      let resolvedAt = issue.resolvedAt;
      if (nextStatus === 'done' && issue.status !== 'done') {
        resolvedAt = now;
      } else if (nextStatus !== 'done' && issue.status === 'done') {
        resolvedAt = null;
      }

      await db
        .update(kanbanIssues)
        .set({
          title: nextTitle,
          description: nextDescription,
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
        .where(eq(kanbanIssues.id, issue.id));

      const activityDrafts: Array<{
        field: string;
        fromValue: string | null;
        toValue: string | null;
      }> = [];
      if (nextStatus !== issue.status) {
        activityDrafts.push({ field: 'status', fromValue: issue.status, toValue: nextStatus });
      }
      if (nextPriority !== issue.priority) {
        activityDrafts.push({
          field: 'priority',
          fromValue: issue.priority,
          toValue: nextPriority,
        });
      }
      if (nextAssigneeId !== issue.assigneeId) {
        activityDrafts.push({
          field: 'assignee',
          fromValue: issue.assigneeId,
          toValue: nextAssigneeId,
        });
      }
      if (nextTitle !== issue.title) {
        activityDrafts.push({ field: 'title', fromValue: issue.title, toValue: nextTitle });
      }
      if (activityDrafts.length > 0) {
        await db.insert(kanbanIssueActivities).values(
          activityDrafts.map((item) => ({
            id: crypto.randomUUID(),
            issueId: issue.id,
            actorId: currentUser.id,
            field: item.field,
            fromValue: item.fromValue,
            toValue: item.toValue,
            createdAt: now,
          })),
        );
      }

      return jsonRpcResult(
        reqId,
        toolSuccess({
          issue: {
            id: issue.id,
            issueKey: issue.issueKey,
            title: nextTitle,
            status: nextStatus,
            priority: nextPriority,
            type: nextType,
            storyPoints: nextPoints,
            assigneeId: nextAssigneeId,
            sprintId: nextSprintId,
            labels: nextLabels,
            updatedAt: now.toISOString(),
          },
        }),
      );
    }

    if (toolName === 'kanban_add_comment') {
      const schema = z.object({
        body: z.string().trim().min(1).max(4000),
      });
      const parsedArgs = schema.safeParse(args);
      if (!parsedArgs.success) {
        return jsonRpcResult(reqId, toolError('Texto de comentário inválido.'));
      }
      const resolved = await resolveIssueForMcp(db, args, currentUser, aiConnector);
      if (!resolved) {
        return jsonRpcResult(reqId, toolError('Issue não encontrada ou sem permissão.'));
      }
      if (!resolved.access.canEdit) {
        return jsonRpcResult(reqId, toolError('Sem permissão para comentar neste projeto.'));
      }

      const now = new Date();
      const commentId = crypto.randomUUID();
      await db.insert(kanbanIssueComments).values({
        id: commentId,
        issueId: resolved.issue.id,
        authorId: currentUser.id,
        body: parsedArgs.data.body,
        createdAt: now,
        updatedAt: now,
      });

      return jsonRpcResult(
        reqId,
        toolSuccess({
          comment: {
            id: commentId,
            issueId: resolved.issue.id,
            issueKey: resolved.issue.issueKey,
            authorId: currentUser.id,
            author: serializeUserSummary(currentUser),
            body: parsedArgs.data.body,
            createdAt: now.toISOString(),
          },
        }),
      );
    }

    if (toolName === 'kanban_manage_sprints') {
      const action = typeof args.action === 'string' ? args.action : '';
      if (action === 'list') {
        const access = await resolveProjectForMcp(db, args, currentUser, aiConnector);
        if (!access) {
          return jsonRpcResult(reqId, toolError('Projeto não encontrado ou sem permissão.'));
        }
        const sprints = await db
          .select()
          .from(kanbanSprints)
          .where(eq(kanbanSprints.projectId, access.project.id))
          .orderBy(desc(kanbanSprints.createdAt))
          .all();
        return jsonRpcResult(
          reqId,
          toolSuccess({
            sprints: sprints.map((sp) => ({
              id: sp.id,
              projectId: sp.projectId,
              name: sp.name,
              goal: sp.goal,
              status: sp.status,
              startsAt: sp.startsAt ? sp.startsAt.toISOString() : null,
              endsAt: sp.endsAt ? sp.endsAt.toISOString() : null,
            })),
          }),
        );
      }

      if (action === 'create') {
        const access = await resolveProjectForMcp(db, args, currentUser, aiConnector);
        if (!access || !access.canEdit) {
          return jsonRpcResult(reqId, toolError('Sem permissão para criar sprint no projeto.'));
        }
        const sprintName = typeof args.name === 'string' ? args.name.trim() : '';
        if (!sprintName) {
          return jsonRpcResult(reqId, toolError('Informe o nome da sprint.'));
        }
        const now = new Date();
        const sprintId = crypto.randomUUID();
        const goal = typeof args.goal === 'string' ? args.goal.trim() : '';
        await db.insert(kanbanSprints).values({
          id: sprintId,
          projectId: access.project.id,
          name: sprintName,
          goal,
          status: 'planned',
          startsAt: typeof args.startsAt === 'string' ? new Date(args.startsAt) : null,
          endsAt: typeof args.endsAt === 'string' ? new Date(args.endsAt) : null,
          completedAt: null,
          createdAt: now,
        });
        return jsonRpcResult(
          reqId,
          toolSuccess({
            sprint: {
              id: sprintId,
              projectId: access.project.id,
              name: sprintName,
              goal,
              status: 'planned',
            },
          }),
        );
      }

      if (action === 'start' || action === 'complete') {
        const sprintId = typeof args.sprintId === 'string' ? args.sprintId.trim() : '';
        if (!sprintId) {
          return jsonRpcResult(reqId, toolError('Informe sprintId para iniciar ou concluir.'));
        }
        const sprint = await db
          .select()
          .from(kanbanSprints)
          .where(eq(kanbanSprints.id, sprintId))
          .get();
        if (!sprint) {
          return jsonRpcResult(reqId, toolError('Sprint não encontrada.'));
        }
        const access = await resolveProjectAccess(db, sprint.projectId, currentUser, aiConnector);
        if (!access || !access.canEdit) {
          return jsonRpcResult(reqId, toolError('Sem permissão para alterar esta sprint.'));
        }

        if (action === 'start') {
          if (sprint.status !== 'planned') {
            return jsonRpcResult(reqId, toolError('Apenas sprints planejadas podem iniciar.'));
          }
          const activeOther = await db
            .select({ id: kanbanSprints.id })
            .from(kanbanSprints)
            .where(
              and(
                eq(kanbanSprints.projectId, sprint.projectId),
                eq(kanbanSprints.status, 'active'),
              ),
            )
            .get();
          if (activeOther) {
            return jsonRpcResult(reqId, toolError('Já existe uma sprint ativa neste projeto.'));
          }
          const startsAt =
            typeof args.startsAt === 'string'
              ? new Date(args.startsAt)
              : (sprint.startsAt ?? new Date());
          const endsAt =
            typeof args.endsAt === 'string'
              ? new Date(args.endsAt)
              : (sprint.endsAt ?? new Date(startsAt.getTime() + 14 * 86_400_000));
          await db
            .update(kanbanSprints)
            .set({ status: 'active', startsAt, endsAt })
            .where(eq(kanbanSprints.id, sprintId));
          return jsonRpcResult(reqId, toolSuccess({ ok: true, sprintId, status: 'active' }));
        }

        if (sprint.status !== 'active') {
          return jsonRpcResult(reqId, toolError('Apenas sprints ativas podem ser concluídas.'));
        }
        const rolloverSprintId =
          typeof args.rolloverSprintId === 'string' ? args.rolloverSprintId : null;
        const nowMs = Date.now();
        const sprintIssues = await db
          .select()
          .from(kanbanIssues)
          .where(eq(kanbanIssues.sprintId, sprintId))
          .all();
        const unfinished = sprintIssues.filter(
          (item) => item.status !== 'done' && item.status !== 'cancelled',
        );
        const statements: D1PreparedStatement[] = [
          c.env.DB.prepare(
            'UPDATE kanban_sprints SET status = ?, completed_at = ? WHERE id = ?',
          ).bind('completed', nowMs, sprintId),
        ];
        for (const item of unfinished) {
          const nextStatus =
            rolloverSprintId === null && item.status === 'todo' ? 'backlog' : item.status;
          statements.push(
            c.env.DB.prepare(
              'UPDATE kanban_issues SET sprint_id = ?, status = ?, updated_at = ? WHERE id = ?',
            ).bind(rolloverSprintId, nextStatus, nowMs, item.id),
          );
        }
        await c.env.DB.batch(statements);
        return jsonRpcResult(
          reqId,
          toolSuccess({
            ok: true,
            sprintId,
            completedIssues: sprintIssues.length - unfinished.length,
            rolledOverIssues: unfinished.length,
          }),
        );
      }

      return jsonRpcResult(reqId, toolError('Ação inválida em kanban_manage_sprints.'));
    }

    if (toolName === 'github_list_project_items') {
      const access = await resolveProjectForMcp(db, args, currentUser, aiConnector);
      if (!access) {
        return jsonRpcResult(reqId, toolError('Projeto não encontrado ou sem permissão.'));
      }
      const kindFilter = typeof args.kind === 'string' ? args.kind : '';
      const stateFilter = typeof args.state === 'string' ? args.state : '';

      const [repos, links] = await Promise.all([
        db
          .select()
          .from(githubProjectRepos)
          .where(eq(githubProjectRepos.projectId, access.project.id))
          .orderBy(asc(githubProjectRepos.repoFullName))
          .all(),
        db
          .select()
          .from(githubIssueLinks)
          .where(eq(githubIssueLinks.projectId, access.project.id))
          .orderBy(desc(githubIssueLinks.updatedAt))
          .all(),
      ]);

      const filteredLinks = links.filter((item) => {
        if (kindFilter && item.kind !== kindFilter) return false;
        if (stateFilter && item.state !== stateFilter) return false;
        return true;
      });

      const issueIds = filteredLinks
        .map((l) => l.issueId)
        .filter((id): id is string => Boolean(id));
      const issueMap = await loadLinkedIssueSummaryMap(db, issueIds);

      return jsonRpcResult(
        reqId,
        toolSuccess({
          project: { id: access.project.id, key: access.project.key, name: access.project.name },
          repos: repos.map((repo) => ({
            id: repo.id,
            repoFullName: repo.repoFullName,
            repoUrl: repo.repoUrl,
            defaultBranch: repo.defaultBranch,
            autoLinkByKey: repo.autoLinkByKey,
            autoMoveStatus: repo.autoMoveStatus,
          })),
          items: filteredLinks.map((row) =>
            serializeGithubLink(row, row.issueId ? (issueMap.get(row.issueId) ?? null) : null),
          ),
        }),
      );
    }

    if (toolName === 'github_link_issue_or_pr') {
      const schema = z.object({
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
      const parsedArgs = schema.safeParse(args);
      if (!parsedArgs.success) {
        return jsonRpcResult(reqId, toolError('Parâmetros inválidos para vincular item GitHub.'));
      }
      const access = await resolveProjectForMcp(db, args, currentUser, aiConnector);
      if (!access || !access.canEdit) {
        return jsonRpcResult(
          reqId,
          toolError('Projeto não encontrado ou sem permissão de edição.'),
        );
      }

      try {
        const outcome = await upsertGithubLinkRecord({
          db,
          project: access.project,
          actorUser: currentUser,
          input: parsedArgs.data,
        });
        return jsonRpcResult(reqId, toolSuccess(outcome));
      } catch (err: unknown) {
        return jsonRpcResult(
          reqId,
          toolError(err instanceof Error ? err.message : 'Erro ao vincular item GitHub.'),
        );
      }
    }

    if (toolName === 'github_create_flow_issue_from_github') {
      const schema = z.object({
        linkId: z.string().trim().min(1),
        type: z.enum(['epic', 'story', 'task', 'bug', 'subtask']).optional(),
        priority: z.enum(['lowest', 'low', 'medium', 'high', 'critical']).optional(),
      });
      const parsedArgs = schema.safeParse(args);
      if (!parsedArgs.success) {
        return jsonRpcResult(
          reqId,
          toolError('Informe linkId válido para criar tarefa a partir do GitHub.'),
        );
      }

      const link = await db
        .select()
        .from(githubIssueLinks)
        .where(eq(githubIssueLinks.id, parsedArgs.data.linkId))
        .get();
      if (!link) {
        return jsonRpcResult(reqId, toolError('Item GitHub não encontrado.'));
      }
      const access = await resolveProjectAccess(db, link.projectId, currentUser, aiConnector);
      if (!access || !access.canEdit) {
        return jsonRpcResult(reqId, toolError('Sem permissão para criar tarefa neste projeto.'));
      }
      if (link.issueId) {
        return jsonRpcResult(reqId, toolError('Este item GitHub já está vinculado a uma tarefa.'));
      }

      const created = await createFlowIssueFromGithubLink({
        db,
        d1: c.env.DB,
        project: access.project,
        link,
        actorUser: currentUser,
        type: parsedArgs.data.type,
        priority: parsedArgs.data.priority,
        auditContext,
      });
      return jsonRpcResult(reqId, toolSuccess(created));
    }

    const docsSpaceResult = await executeDocsSpaceTool(toolName, args, {
      db,
      d1: c.env.DB,
      bucket: c.env.BUCKET,
      currentUser,
      aiConnector,
      auditContext,
    });
    if (docsSpaceResult) {
      return jsonRpcResult(reqId, docsSpaceResult);
    }

    if (toolName === 'docs_list_pages') {
      const spaceKey = typeof args.spaceKey === 'string' ? args.spaceKey.trim().toUpperCase() : '';
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const limit =
        typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 100) : 30;

      const [spaces, memberships, pages] = await Promise.all([
        db.select().from(docSpaces).orderBy(asc(docSpaces.name)).all(),
        db.select().from(docSpaceMembers).where(eq(docSpaceMembers.userId, currentUser.id)).all(),
        db
          .select()
          .from(docPages)
          .where(isNull(docPages.trashedAt))
          .orderBy(desc(docPages.updatedAt))
          .all(),
      ]);

      const memberSpaceIds = new Set(memberships.map((m) => m.spaceId));
      const allowedSpaces = spaces.filter((space) => {
        if (spaceKey && space.key !== spaceKey) return false;
        if (currentUser.role === 'admin') return true;
        return space.visibility === 'workspace' || memberSpaceIds.has(space.id);
      });
      const allowedSpaceMap = new Map(allowedSpaces.map((sp) => [sp.id, sp]));

      const filteredPages = pages
        .filter((page) => {
          if (!allowedSpaceMap.has(page.spaceId)) return false;
          if (!query) return true;
          const haystack = `${page.title} ${page.excerpt} ${page.contentMarkdown}`.toLowerCase();
          return haystack.includes(query);
        })
        .slice(0, limit);

      return jsonRpcResult(
        reqId,
        toolSuccess({
          spaces: allowedSpaces.map((sp) => ({
            id: sp.id,
            key: sp.key,
            name: sp.name,
            visibility: sp.visibility,
          })),
          pages: filteredPages.map((pg) => ({
            id: pg.id,
            spaceId: pg.spaceId,
            spaceKey: allowedSpaceMap.get(pg.spaceId)?.key ?? '',
            title: pg.title,
            slug: pg.slug,
            status: pg.status,
            version: pg.version,
            excerpt: pg.excerpt,
            updatedAt: pg.updatedAt.toISOString(),
          })),
        }),
      );
    }

    if (toolName === 'docs_upsert_page') {
      const schema = z.object({
        spaceKey: z.string().trim().min(1).toUpperCase(),
        pageId: z.string().trim().min(1).optional(),
        title: z.string().trim().min(1).max(160),
        contentMarkdown: z.string().max(250_000),
        status: z.enum(['draft', 'published']).optional(),
        labels: z.array(z.string().trim().min(1).max(32)).max(15).optional(),
        changeSummary: z.string().trim().max(200).optional(),
      });
      const parsedArgs = schema.safeParse(args);
      if (!parsedArgs.success) {
        return jsonRpcResult(reqId, toolError('Parâmetros inválidos para página do InovaAtlas.'));
      }

      const space = await db
        .select()
        .from(docSpaces)
        .where(eq(docSpaces.key, parsedArgs.data.spaceKey))
        .get();
      if (!space) {
        return jsonRpcResult(reqId, toolError('Espaço InovaAtlas não encontrado.'));
      }
      const membership = await db
        .select()
        .from(docSpaceMembers)
        .where(
          and(eq(docSpaceMembers.spaceId, space.id), eq(docSpaceMembers.userId, currentUser.id)),
        )
        .get();

      const canEditSpace =
        currentUser.role === 'admin' ||
        (space.visibility === 'workspace' && membership?.role !== 'viewer') ||
        membership?.role === 'admin' ||
        membership?.role === 'editor';
      if (!canEditSpace) {
        return jsonRpcResult(reqId, toolError('Sem permissão para editar páginas neste espaço.'));
      }

      const now = new Date();
      const excerpt = buildDocExcerpt(parsedArgs.data.contentMarkdown);
      const labels = Array.from(new Set(parsedArgs.data.labels ?? []));
      const status = parsedArgs.data.status ?? 'published';

      if (parsedArgs.data.pageId) {
        const existingPage = await db
          .select()
          .from(docPages)
          .where(and(eq(docPages.id, parsedArgs.data.pageId), eq(docPages.spaceId, space.id)))
          .get();
        if (!existingPage) {
          return jsonRpcResult(reqId, toolError('Página não encontrada no espaço informado.'));
        }
        const nextVersion = existingPage.version + 1;
        await db
          .update(docPages)
          .set({
            title: parsedArgs.data.title,
            slug: slugifyDocTitle(parsedArgs.data.title),
            contentMarkdown: parsedArgs.data.contentMarkdown,
            excerpt,
            status,
            labelsJson: JSON.stringify(labels),
            version: nextVersion,
            updatedBy: currentUser.id,
            updatedAt: now,
          })
          .where(eq(docPages.id, existingPage.id));
        await db.insert(docPageRevisions).values({
          id: crypto.randomUUID(),
          pageId: existingPage.id,
          version: nextVersion,
          title: parsedArgs.data.title,
          contentMarkdown: parsedArgs.data.contentMarkdown,
          changeSummary: parsedArgs.data.changeSummary ?? 'Atualizado via conector de IA',
          authorId: currentUser.id,
          createdAt: now,
        });
        return jsonRpcResult(
          reqId,
          toolSuccess({
            page: {
              id: existingPage.id,
              spaceKey: space.key,
              title: parsedArgs.data.title,
              version: nextVersion,
              status,
            },
          }),
        );
      }

      const pageId = crypto.randomUUID();
      await db.insert(docPages).values({
        id: pageId,
        spaceId: space.id,
        parentId: null,
        slug: slugifyDocTitle(parsedArgs.data.title),
        title: parsedArgs.data.title,
        icon: 'FileText',
        coverTone: 'none',
        contentMarkdown: parsedArgs.data.contentMarkdown,
        excerpt,
        status,
        labelsJson: JSON.stringify(labels),
        position: 0,
        version: 1,
        isLocked: false,
        createdBy: currentUser.id,
        updatedBy: currentUser.id,
        publishedAt: status === 'published' ? now : null,
        trashedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(docPageRevisions).values({
        id: crypto.randomUUID(),
        pageId,
        version: 1,
        title: parsedArgs.data.title,
        contentMarkdown: parsedArgs.data.contentMarkdown,
        changeSummary: parsedArgs.data.changeSummary ?? 'Criado via conector de IA',
        authorId: currentUser.id,
        createdAt: now,
      });

      return jsonRpcResult(
        reqId,
        toolSuccess({
          page: {
            id: pageId,
            spaceKey: space.key,
            title: parsedArgs.data.title,
            version: 1,
            status,
          },
        }),
      );
    }

    if (toolName === 'mail_list_threads') {
      const folder = typeof args.folder === 'string' ? args.folder : '';
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const limit =
        typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 100) : 25;

      const userMailboxes = await db
        .select({
          mailboxId: mailboxes.id,
          address: mailboxes.address,
        })
        .from(mailboxMembers)
        .innerJoin(mailboxes, eq(mailboxMembers.mailboxId, mailboxes.id))
        .where(eq(mailboxMembers.userId, currentUser.id))
        .all();

      const mailboxIds = userMailboxes.map((m) => m.mailboxId);
      if (mailboxIds.length === 0) {
        return jsonRpcResult(reqId, toolSuccess({ messages: [] }));
      }

      const rows = await db
        .select({
          id: messages.id,
          threadId: messages.threadId,
          mailboxId: messages.mailboxId,
          fromName: messages.fromName,
          fromAddr: messages.fromAddr,
          subject: messages.subject,
          snippet: messages.snippet,
          folder: messages.folder,
          isRead: messages.isRead,
          receivedAt: messages.receivedAt,
        })
        .from(messages)
        .where(inArray(messages.mailboxId, mailboxIds))
        .orderBy(desc(messages.receivedAt))
        .all();

      const filtered = rows
        .filter((msg) => {
          if (folder && msg.folder !== folder) return false;
          if (!query) return true;
          const haystack =
            `${msg.subject} ${msg.snippet} ${msg.fromName} ${msg.fromAddr}`.toLowerCase();
          return haystack.includes(query);
        })
        .slice(0, limit);

      return jsonRpcResult(
        reqId,
        toolSuccess({
          messages: filtered.map((msg) => ({
            id: msg.id,
            threadId: msg.threadId,
            fromName: msg.fromName,
            fromAddr: msg.fromAddr,
            subject: msg.subject,
            snippet: msg.snippet,
            folder: msg.folder,
            isRead: msg.isRead,
            receivedAt: msg.receivedAt.toISOString(),
          })),
        }),
      );
    }

    if (toolName === 'calendar_list_events') {
      const from = typeof args.from === 'string' ? new Date(args.from) : null;
      const to = typeof args.to === 'string' ? new Date(args.to) : null;
      const limit =
        typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 100) : 50;

      const userCalendars = await db
        .select()
        .from(calendars)
        .where(eq(calendars.ownerId, currentUser.id))
        .all();
      const calIds = userCalendars.map((cal) => cal.id);
      if (calIds.length === 0) {
        return jsonRpcResult(reqId, toolSuccess({ events: [] }));
      }

      const conditions = [inArray(events.calendarId, calIds), eq(events.status, 'confirmed')];
      if (from && !Number.isNaN(from.getTime())) {
        conditions.push(gte(events.endsAt, from));
      }
      if (to && !Number.isNaN(to.getTime())) {
        conditions.push(lte(events.startsAt, to));
      }

      const list = await db
        .select()
        .from(events)
        .where(and(...conditions))
        .orderBy(asc(events.startsAt))
        .limit(limit)
        .all();

      return jsonRpcResult(
        reqId,
        toolSuccess({
          events: list.map((ev) => ({
            id: ev.id,
            calendarId: ev.calendarId,
            title: ev.title,
            description: ev.description,
            location: ev.location,
            meetingUrl: ev.meetingUrl,
            startsAt: ev.startsAt.toISOString(),
            endsAt: ev.endsAt.toISOString(),
            isAllDay: ev.isAllDay,
          })),
        }),
      );
    }

    if (toolName === 'calendar_create_event') {
      const schema = z.object({
        title: z.string().trim().min(1).max(200),
        startsAt: z.string().datetime(),
        endsAt: z.string().datetime(),
        description: z.string().max(2000).optional(),
        location: z.string().max(300).optional(),
        meetingUrl: z.string().max(500).optional(),
        isAllDay: z.boolean().optional(),
        calendarId: z.string().min(1).optional(),
      });
      const parsedArgs = schema.safeParse(args);
      if (!parsedArgs.success) {
        return jsonRpcResult(reqId, toolError('Parâmetros inválidos para criar evento.'));
      }

      const userCalendars = await db
        .select()
        .from(calendars)
        .where(eq(calendars.ownerId, currentUser.id))
        .all();
      const targetCalendar = parsedArgs.data.calendarId
        ? userCalendars.find((cal) => cal.id === parsedArgs.data.calendarId)
        : userCalendars[0];
      if (!targetCalendar) {
        return jsonRpcResult(reqId, toolError('Agenda não encontrada para a conta vinculada.'));
      }

      const eventId = crypto.randomUUID();
      await db.insert(events).values({
        id: eventId,
        calendarId: targetCalendar.id,
        uid: `${crypto.randomUUID()}@inovacode`,
        title: parsedArgs.data.title,
        description: parsedArgs.data.description ?? '',
        location: parsedArgs.data.location ?? '',
        meetingUrl: parsedArgs.data.meetingUrl ?? '',
        startsAt: new Date(parsedArgs.data.startsAt),
        endsAt: new Date(parsedArgs.data.endsAt),
        isAllDay: parsedArgs.data.isAllDay ?? false,
        reminderMinutes: 10,
        status: 'confirmed',
        myRsvp: 'accepted',
      });

      return jsonRpcResult(
        reqId,
        toolSuccess({
          event: {
            id: eventId,
            calendarId: targetCalendar.id,
            title: parsedArgs.data.title,
            startsAt: parsedArgs.data.startsAt,
            endsAt: parsedArgs.data.endsAt,
          },
        }),
      );
    }

    if (toolName === 'drive_list_files') {
      const folderId =
        args.folderId === null
          ? null
          : typeof args.folderId === 'string' && args.folderId.trim().length > 0
            ? args.folderId.trim()
            : undefined;
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const limit =
        typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 100) : 50;

      const [userFolders, userFiles] = await Promise.all([
        db
          .select()
          .from(folders)
          .where(eq(folders.ownerId, currentUser.id))
          .orderBy(asc(folders.name))
          .all(),
        db
          .select()
          .from(files)
          .where(and(eq(files.ownerId, currentUser.id), isNull(files.trashedAt)))
          .orderBy(desc(files.createdAt))
          .all(),
      ]);

      const filteredFolders = userFolders.filter((folder) => {
        if (folderId !== undefined && folder.parentId !== folderId) return false;
        if (!query) return true;
        return folder.name.toLowerCase().includes(query);
      });

      const filteredFiles = userFiles
        .filter((file) => {
          if (folderId !== undefined && file.folderId !== folderId) return false;
          if (!query) return true;
          return file.name.toLowerCase().includes(query);
        })
        .slice(0, limit);

      return jsonRpcResult(
        reqId,
        toolSuccess({
          folders: filteredFolders.map((f) => ({
            id: f.id,
            parentId: f.parentId,
            name: f.name,
            createdAt: f.createdAt.toISOString(),
          })),
          files: filteredFiles.map((f) => ({
            id: f.id,
            folderId: f.folderId,
            name: f.name,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            createdAt: f.createdAt.toISOString(),
          })),
        }),
      );
    }

    return jsonRpcError(reqId, -32601, `Ferramenta não implementada: ${toolName}`);
  });

  return router;
}
