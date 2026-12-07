import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { AiConnectorScope, AppDb } from '@inovamail/db';
import {
  docPageAttachments,
  docPages,
  docSpaceMembers,
  docSpaces,
  recordAuditLog,
  users,
} from '@inovamail/db';
import type { AiConnectorContext, UserRecord } from './types.ts';

export interface McpToolDefinition {
  name: string;
  description: string;
  requiredScope: AiConnectorScope;
  requiresAdmin?: boolean;
  inputSchema: Record<string, unknown>;
}

export interface McpToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export interface AuditContext {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface DocsSpaceToolExecutionContext {
  db: AppDb;
  d1: D1Database;
  bucket: R2Bucket;
  currentUser: UserRecord;
  aiConnector: AiConnectorContext | null;
  auditContext: AuditContext;
}

const spaceToneSchema = z.enum(['primary', 'secondary', 'accent', 'success', 'warning']);
const spaceVisibilitySchema = z.enum(['workspace', 'restricted']);
const spaceMemberRoleSchema = z.enum(['admin', 'editor', 'viewer']);

const listSpacesSchema = z.object({
  spaceKey: z.string().trim().min(1).toUpperCase().optional(),
  visibility: spaceVisibilitySchema.optional(),
  includeMembers: z.boolean().optional(),
});

const createSpaceSchema = z.object({
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,12}$/),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(400).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  tone: spaceToneSchema.optional(),
  visibility: spaceVisibilitySchema.optional(),
});

const updateSpaceSchema = z.object({
  spaceId: z.string().trim().min(1).optional(),
  spaceKey: z.string().trim().min(1).toUpperCase().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(400).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  tone: spaceToneSchema.optional(),
  visibility: spaceVisibilitySchema.optional(),
});

const deleteSpaceSchema = z.object({
  spaceId: z.string().trim().min(1).optional(),
  spaceKey: z.string().trim().min(1).toUpperCase().optional(),
  confirmKey: z.string().trim().min(1).toUpperCase(),
});

const manageSpaceMembersSchema = z.object({
  action: z.enum(['list', 'upsert', 'remove']),
  spaceId: z.string().trim().min(1).optional(),
  spaceKey: z.string().trim().min(1).toUpperCase().optional(),
  userId: z.string().trim().min(1).optional(),
  userEmail: z.string().trim().email().toLowerCase().optional(),
  role: spaceMemberRoleSchema.optional(),
});

export const DOCS_SPACE_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: 'docs_list_spaces',
    description: 'Lista os espaços do InovaAtlas com contagem de páginas, membros e configurações.',
    requiredScope: 'docs:read',
    inputSchema: {
      type: 'object',
      properties: {
        spaceKey: { type: 'string' },
        visibility: { type: 'string', enum: ['workspace', 'restricted'] },
        includeMembers: { type: 'boolean' },
      },
    },
  },
  {
    name: 'docs_create_space',
    description:
      'Cria um novo espaço no InovaAtlas com página inicial padrão (requer token de administrador).',
    requiredScope: 'docs:write',
    requiresAdmin: true,
    inputSchema: {
      type: 'object',
      required: ['key', 'name'],
      properties: {
        key: {
          type: 'string',
          description: 'Chave curta maiúscula de 2 a 12 caracteres alfanuméricos (ex.: ENG, PROD).',
        },
        name: { type: 'string' },
        description: { type: 'string' },
        icon: { type: 'string' },
        tone: {
          type: 'string',
          enum: ['primary', 'secondary', 'accent', 'success', 'warning'],
        },
        visibility: { type: 'string', enum: ['workspace', 'restricted'] },
      },
    },
  },
  {
    name: 'docs_update_space',
    description:
      'Atualiza nome, descrição, ícone, cor ou visibilidade de um espaço no InovaAtlas (requer token de administrador).',
    requiredScope: 'docs:write',
    requiresAdmin: true,
    inputSchema: {
      type: 'object',
      properties: {
        spaceId: { type: 'string' },
        spaceKey: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        icon: { type: 'string' },
        tone: {
          type: 'string',
          enum: ['primary', 'secondary', 'accent', 'success', 'warning'],
        },
        visibility: { type: 'string', enum: ['workspace', 'restricted'] },
      },
    },
  },
  {
    name: 'docs_delete_space',
    description:
      'Exclui permanentemente um espaço do InovaAtlas e suas páginas e anexos (requer token de administrador e confirmKey igual à chave do espaço).',
    requiredScope: 'docs:write',
    requiresAdmin: true,
    inputSchema: {
      type: 'object',
      required: ['confirmKey'],
      properties: {
        spaceId: { type: 'string' },
        spaceKey: { type: 'string' },
        confirmKey: {
          type: 'string',
          description: 'Chave exata do espaço para confirmar a exclusão permanente.',
        },
      },
    },
  },
  {
    name: 'docs_manage_space_members',
    description:
      'Lista, adiciona, altera papel ou remove membros de um espaço no InovaAtlas (requer token de administrador).',
    requiredScope: 'docs:read',
    requiresAdmin: true,
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'upsert', 'remove'] },
        spaceId: { type: 'string' },
        spaceKey: { type: 'string' },
        userId: { type: 'string' },
        userEmail: { type: 'string' },
        role: { type: 'string', enum: ['admin', 'editor', 'viewer'] },
      },
    },
  },
];

function toolSuccess(payload: unknown): McpToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function toolError(message: string): McpToolResult {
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

async function resolveDocSpace(
  db: AppDb,
  identifier: { spaceId?: string; spaceKey?: string },
): Promise<typeof docSpaces.$inferSelect | null> {
  if (identifier.spaceId) {
    const found = await db
      .select()
      .from(docSpaces)
      .where(eq(docSpaces.id, identifier.spaceId))
      .get();
    return found ?? null;
  }
  if (identifier.spaceKey) {
    const found = await db
      .select()
      .from(docSpaces)
      .where(eq(docSpaces.key, identifier.spaceKey))
      .get();
    return found ?? null;
  }
  return null;
}

async function resolveTargetUser(
  db: AppDb,
  identifier: { userId?: string; userEmail?: string },
): Promise<{
  id: string;
  email: string;
  name: string;
  status: 'pending' | 'active' | 'disabled';
} | null> {
  if (identifier.userId) {
    const found = await db
      .select({ id: users.id, email: users.email, name: users.name, status: users.status })
      .from(users)
      .where(eq(users.id, identifier.userId))
      .get();
    return found ?? null;
  }
  if (identifier.userEmail) {
    const found = await db
      .select({ id: users.id, email: users.email, name: users.name, status: users.status })
      .from(users)
      .where(eq(users.email, identifier.userEmail))
      .get();
    return found ?? null;
  }
  return null;
}

async function handleListSpaces(
  ctx: DocsSpaceToolExecutionContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const parsed = listSpacesSchema.safeParse(args);
  if (!parsed.success) {
    return toolError('Parâmetros inválidos para listar espaços do InovaAtlas.');
  }

  const includeMembers = Boolean(parsed.data.includeMembers);
  const [allSpaces, allMembers, activePages] = await Promise.all([
    ctx.db.select().from(docSpaces).orderBy(asc(docSpaces.name)).all(),
    ctx.db
      .select({
        id: docSpaceMembers.id,
        spaceId: docSpaceMembers.spaceId,
        userId: docSpaceMembers.userId,
        role: docSpaceMembers.role,
        createdAt: docSpaceMembers.createdAt,
        email: users.email,
        name: users.name,
      })
      .from(docSpaceMembers)
      .innerJoin(users, eq(docSpaceMembers.userId, users.id))
      .orderBy(asc(users.name))
      .all(),
    ctx.db
      .select({ id: docPages.id, spaceId: docPages.spaceId })
      .from(docPages)
      .where(isNull(docPages.trashedAt))
      .all(),
  ]);

  const pageCountBySpace = new Map<string, number>();
  for (const page of activePages) {
    pageCountBySpace.set(page.spaceId, (pageCountBySpace.get(page.spaceId) ?? 0) + 1);
  }

  const membersBySpace = new Map<string, Array<(typeof allMembers)[number]>>();
  const myMemberSpaceIds = new Set<string>();
  for (const member of allMembers) {
    const list = membersBySpace.get(member.spaceId) ?? [];
    list.push(member);
    membersBySpace.set(member.spaceId, list);
    if (member.userId === ctx.currentUser.id) {
      myMemberSpaceIds.add(member.spaceId);
    }
  }

  const visibleSpaces = allSpaces.filter((space) => {
    if (parsed.data.spaceKey && space.key !== parsed.data.spaceKey) return false;
    if (parsed.data.visibility && space.visibility !== parsed.data.visibility) return false;
    if (ctx.currentUser.role === 'admin') return true;
    return space.visibility === 'workspace' || myMemberSpaceIds.has(space.id);
  });

  return toolSuccess({
    spaces: visibleSpaces.map((space) => {
      const spaceMembers = membersBySpace.get(space.id) ?? [];
      return {
        id: space.id,
        key: space.key,
        name: space.name,
        description: space.description,
        icon: space.icon,
        tone: space.tone,
        visibility: space.visibility,
        createdBy: space.createdBy,
        pageCount: pageCountBySpace.get(space.id) ?? 0,
        memberCount: spaceMembers.length,
        createdAt: space.createdAt.toISOString(),
        updatedAt: space.updatedAt.toISOString(),
        ...(includeMembers
          ? {
              members: spaceMembers.map((m) => ({
                id: m.id,
                userId: m.userId,
                email: m.email,
                name: m.name,
                role: m.role,
                createdAt: m.createdAt.toISOString(),
              })),
            }
          : {}),
      };
    }),
  });
}

async function handleCreateSpace(
  ctx: DocsSpaceToolExecutionContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const parsed = createSpaceSchema.safeParse(args);
  if (!parsed.success) {
    return toolError('Parâmetros inválidos para criação de espaço no InovaAtlas.');
  }

  const existing = await ctx.db
    .select({ id: docSpaces.id })
    .from(docSpaces)
    .where(eq(docSpaces.key, parsed.data.key))
    .get();
  if (existing) {
    return toolError('Já existe um espaço com esta chave.');
  }

  const now = new Date();
  const nowMs = now.getTime();
  const spaceId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const homePageId = crypto.randomUUID();
  const revisionId = crypto.randomUUID();
  const icon = parsed.data.icon ?? 'BookOpen';
  const tone = parsed.data.tone ?? 'primary';
  const visibility = parsed.data.visibility ?? 'workspace';
  const description = parsed.data.description ?? '';
  const homeTitle = `Início — ${parsed.data.name}`;
  const homeMarkdown = `## ${parsed.data.name}\n\n${description || 'Página inicial do espaço de documentação.'}\n`;
  const homeSlug = slugifyDocTitle(homeTitle);
  const homeExcerpt = buildDocExcerpt(homeMarkdown);

  await ctx.d1.batch([
    ctx.d1
      .prepare(
        'INSERT INTO doc_spaces (id, key, name, description, icon, tone, visibility, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        spaceId,
        parsed.data.key,
        parsed.data.name,
        description,
        icon,
        tone,
        visibility,
        ctx.currentUser.id,
        nowMs,
        nowMs,
      ),
    ctx.d1
      .prepare(
        'INSERT INTO doc_space_members (id, space_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(memberId, spaceId, ctx.currentUser.id, 'admin', nowMs),
    ctx.d1
      .prepare(
        'INSERT INTO doc_pages (id, space_id, parent_id, slug, title, icon, cover_tone, content_markdown, excerpt, status, labels_json, position, version, is_locked, created_by, updated_by, published_at, trashed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        homePageId,
        spaceId,
        null,
        homeSlug,
        homeTitle,
        icon,
        tone,
        homeMarkdown,
        homeExcerpt,
        'published',
        '[]',
        0,
        1,
        0,
        ctx.currentUser.id,
        ctx.currentUser.id,
        nowMs,
        null,
        nowMs,
        nowMs,
      ),
    ctx.d1
      .prepare(
        'INSERT INTO doc_page_revisions (id, page_id, version, title, content_markdown, change_summary, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        revisionId,
        homePageId,
        1,
        homeTitle,
        homeMarkdown,
        'Criação do espaço via MCP',
        ctx.currentUser.id,
        nowMs,
      ),
  ]);

  await recordAuditLog(ctx.db, {
    actorUserId: ctx.currentUser.id,
    actorEmail: ctx.currentUser.email,
    action: 'docs.space.create',
    targetType: 'doc_space',
    targetId: spaceId,
    status: 'success',
    metadata: {
      key: parsed.data.key,
      name: parsed.data.name,
      visibility,
      via: 'mcp',
      connectorId: ctx.aiConnector?.id ?? null,
    },
    ...ctx.auditContext,
  });

  return toolSuccess({
    space: {
      id: spaceId,
      key: parsed.data.key,
      name: parsed.data.name,
      description,
      icon,
      tone,
      visibility,
      createdBy: ctx.currentUser.id,
      pageCount: 1,
      memberCount: 1,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    },
    homePageId,
  });
}

async function handleUpdateSpace(
  ctx: DocsSpaceToolExecutionContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const parsed = updateSpaceSchema.safeParse(args);
  if (!parsed.success) {
    return toolError('Parâmetros inválidos para atualizar espaço do InovaAtlas.');
  }

  if (!parsed.data.spaceId && !parsed.data.spaceKey) {
    return toolError('Informe spaceId ou spaceKey para atualizar o espaço.');
  }

  const hasUpdates =
    parsed.data.name !== undefined ||
    parsed.data.description !== undefined ||
    parsed.data.icon !== undefined ||
    parsed.data.tone !== undefined ||
    parsed.data.visibility !== undefined;
  if (!hasUpdates) {
    return toolError('Informe ao menos um campo para atualizar no espaço.');
  }

  const existing = await resolveDocSpace(ctx.db, {
    spaceId: parsed.data.spaceId,
    spaceKey: parsed.data.spaceKey,
  });
  if (!existing) {
    return toolError('Espaço InovaAtlas não encontrado.');
  }

  const now = new Date();
  const updates: Partial<typeof docSpaces.$inferInsert> = {
    updatedAt: now,
  };
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.description !== undefined) updates.description = parsed.data.description;
  if (parsed.data.icon !== undefined) updates.icon = parsed.data.icon;
  if (parsed.data.tone !== undefined) updates.tone = parsed.data.tone;
  if (parsed.data.visibility !== undefined) updates.visibility = parsed.data.visibility;

  await ctx.db.update(docSpaces).set(updates).where(eq(docSpaces.id, existing.id));
  const updated = await ctx.db.select().from(docSpaces).where(eq(docSpaces.id, existing.id)).get();
  const resolved = updated ?? existing;

  await recordAuditLog(ctx.db, {
    actorUserId: ctx.currentUser.id,
    actorEmail: ctx.currentUser.email,
    action: 'docs.space.update',
    targetType: 'doc_space',
    targetId: resolved.id,
    status: 'success',
    metadata: {
      key: resolved.key,
      name: resolved.name,
      visibility: resolved.visibility,
      via: 'mcp',
      connectorId: ctx.aiConnector?.id ?? null,
    },
    ...ctx.auditContext,
  });

  return toolSuccess({
    space: {
      id: resolved.id,
      key: resolved.key,
      name: resolved.name,
      description: resolved.description,
      icon: resolved.icon,
      tone: resolved.tone,
      visibility: resolved.visibility,
      createdBy: resolved.createdBy,
      createdAt: resolved.createdAt.toISOString(),
      updatedAt: resolved.updatedAt.toISOString(),
    },
  });
}

async function handleDeleteSpace(
  ctx: DocsSpaceToolExecutionContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const parsed = deleteSpaceSchema.safeParse(args);
  if (!parsed.success) {
    return toolError('Parâmetros inválidos para excluir espaço do InovaAtlas.');
  }

  if (!parsed.data.spaceId && !parsed.data.spaceKey) {
    return toolError('Informe spaceId ou spaceKey para excluir o espaço.');
  }

  const existing = await resolveDocSpace(ctx.db, {
    spaceId: parsed.data.spaceId,
    spaceKey: parsed.data.spaceKey,
  });
  if (!existing) {
    return toolError('Espaço InovaAtlas não encontrado.');
  }

  if (parsed.data.confirmKey !== existing.key) {
    return toolError(
      `Confirmação inválida. Informe confirmKey="${existing.key}" para excluir o espaço.`,
    );
  }

  const spacePages = await ctx.db
    .select({ id: docPages.id })
    .from(docPages)
    .where(eq(docPages.spaceId, existing.id))
    .all();
  const pageIds = spacePages.map((p) => p.id);

  const attachmentRows =
    pageIds.length > 0
      ? await ctx.db
          .select({ r2Key: docPageAttachments.r2Key })
          .from(docPageAttachments)
          .where(inArray(docPageAttachments.pageId, pageIds))
          .all()
      : [];

  if (attachmentRows.length > 0) {
    await Promise.all(attachmentRows.map((item) => ctx.bucket.delete(item.r2Key)));
  }

  await ctx.db.delete(docSpaces).where(eq(docSpaces.id, existing.id));

  await recordAuditLog(ctx.db, {
    actorUserId: ctx.currentUser.id,
    actorEmail: ctx.currentUser.email,
    action: 'docs.space.delete',
    targetType: 'doc_space',
    targetId: existing.id,
    status: 'success',
    metadata: {
      key: existing.key,
      name: existing.name,
      deletedPages: pageIds.length,
      deletedAttachments: attachmentRows.length,
      via: 'mcp',
      connectorId: ctx.aiConnector?.id ?? null,
    },
    ...ctx.auditContext,
  });

  return toolSuccess({
    ok: true,
    deletedSpace: {
      id: existing.id,
      key: existing.key,
      name: existing.name,
    },
    deletedPages: pageIds.length,
    deletedAttachments: attachmentRows.length,
  });
}

async function handleManageSpaceMembers(
  ctx: DocsSpaceToolExecutionContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const parsed = manageSpaceMembersSchema.safeParse(args);
  if (!parsed.success) {
    return toolError('Parâmetros inválidos para gerenciar membros do espaço.');
  }

  if (!parsed.data.spaceId && !parsed.data.spaceKey) {
    return toolError('Informe spaceId ou spaceKey do espaço.');
  }

  const space = await resolveDocSpace(ctx.db, {
    spaceId: parsed.data.spaceId,
    spaceKey: parsed.data.spaceKey,
  });
  if (!space) {
    return toolError('Espaço InovaAtlas não encontrado.');
  }

  if (parsed.data.action === 'list') {
    const members = await ctx.db
      .select({
        id: docSpaceMembers.id,
        userId: docSpaceMembers.userId,
        role: docSpaceMembers.role,
        email: users.email,
        name: users.name,
        createdAt: docSpaceMembers.createdAt,
      })
      .from(docSpaceMembers)
      .innerJoin(users, eq(docSpaceMembers.userId, users.id))
      .where(eq(docSpaceMembers.spaceId, space.id))
      .orderBy(asc(users.name))
      .all();

    return toolSuccess({
      space: {
        id: space.id,
        key: space.key,
        name: space.name,
        visibility: space.visibility,
      },
      members: members.map((item) => ({
        id: item.id,
        userId: item.userId,
        email: item.email,
        name: item.name,
        role: item.role,
        createdAt: item.createdAt.toISOString(),
      })),
    });
  }

  if (!parsed.data.userId && !parsed.data.userEmail) {
    return toolError('Informe userId ou userEmail do usuário.');
  }

  if (parsed.data.action === 'upsert') {
    const targetUser = await resolveTargetUser(ctx.db, {
      userId: parsed.data.userId,
      userEmail: parsed.data.userEmail,
    });
    if (!targetUser || targetUser.status === 'disabled') {
      return toolError('Usuário não encontrado ou desativado.');
    }

    const role = parsed.data.role ?? 'editor';
    const now = new Date();
    const memberId = crypto.randomUUID();
    await ctx.db
      .insert(docSpaceMembers)
      .values({
        id: memberId,
        spaceId: space.id,
        userId: targetUser.id,
        role,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [docSpaceMembers.spaceId, docSpaceMembers.userId],
        set: { role },
      });

    const saved = await ctx.db
      .select()
      .from(docSpaceMembers)
      .where(and(eq(docSpaceMembers.spaceId, space.id), eq(docSpaceMembers.userId, targetUser.id)))
      .get();

    await recordAuditLog(ctx.db, {
      actorUserId: ctx.currentUser.id,
      actorEmail: ctx.currentUser.email,
      action: 'docs.space.member.upsert',
      targetType: 'doc_space',
      targetId: space.id,
      status: 'success',
      metadata: {
        memberUserId: targetUser.id,
        memberEmail: targetUser.email,
        role,
        via: 'mcp',
        connectorId: ctx.aiConnector?.id ?? null,
      },
      ...ctx.auditContext,
    });

    return toolSuccess({
      space: { id: space.id, key: space.key, name: space.name },
      member: {
        id: saved?.id ?? memberId,
        userId: targetUser.id,
        email: targetUser.email,
        name: targetUser.name,
        role,
        createdAt: (saved?.createdAt ?? now).toISOString(),
      },
    });
  }

  const targetUser = await resolveTargetUser(ctx.db, {
    userId: parsed.data.userId,
    userEmail: parsed.data.userEmail,
  });
  const targetUserId = targetUser?.id ?? parsed.data.userId ?? '';
  if (!targetUserId) {
    return toolError('Usuário não encontrado.');
  }

  const existingMember = await ctx.db
    .select()
    .from(docSpaceMembers)
    .where(and(eq(docSpaceMembers.spaceId, space.id), eq(docSpaceMembers.userId, targetUserId)))
    .get();
  if (!existingMember) {
    return toolError('Membro não encontrado no espaço.');
  }

  if (targetUserId === space.createdBy) {
    return toolError('Não é possível remover o criador do espaço.');
  }

  await ctx.db.delete(docSpaceMembers).where(eq(docSpaceMembers.id, existingMember.id));

  await recordAuditLog(ctx.db, {
    actorUserId: ctx.currentUser.id,
    actorEmail: ctx.currentUser.email,
    action: 'docs.space.member.remove',
    targetType: 'doc_space',
    targetId: space.id,
    status: 'success',
    metadata: {
      memberUserId: targetUserId,
      via: 'mcp',
      connectorId: ctx.aiConnector?.id ?? null,
    },
    ...ctx.auditContext,
  });

  return toolSuccess({
    ok: true,
    spaceId: space.id,
    spaceKey: space.key,
    removedUserId: targetUserId,
  });
}

export async function executeDocsSpaceTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DocsSpaceToolExecutionContext,
): Promise<McpToolResult | null> {
  if (toolName === 'docs_list_spaces') {
    return handleListSpaces(ctx, args);
  }
  if (
    toolName === 'docs_create_space' ||
    toolName === 'docs_update_space' ||
    toolName === 'docs_delete_space' ||
    toolName === 'docs_manage_space_members'
  ) {
    if (ctx.currentUser.role !== 'admin') {
      return toolError(
        'Permissão de administrador necessária para gerenciar espaços no InovaAtlas.',
      );
    }
  }
  switch (toolName) {
    case 'docs_create_space':
      return handleCreateSpace(ctx, args);
    case 'docs_update_space':
      return handleUpdateSpace(ctx, args);
    case 'docs_delete_space':
      return handleDeleteSpace(ctx, args);
    case 'docs_manage_space_members':
      return handleManageSpaceMembers(ctx, args);
    default:
      return null;
  }
}
