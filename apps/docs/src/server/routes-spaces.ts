import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  createDb,
  docPages,
  docSpaceMembers,
  docSpaces,
  recordAuditLog,
  users,
} from '@inovamail/db';
import { buildExcerpt, resolveSpaceAccess, serializeUserSummary, slugifyTitle } from './access.ts';
import { getRequestAuditContext } from './authMiddleware.ts';
import type { HonoAppContext } from './types.ts';

const spaceToneSchema = z.enum(['primary', 'secondary', 'accent', 'success', 'warning']);
const spaceVisibilitySchema = z.enum(['workspace', 'restricted']);
const spaceMemberRoleSchema = z.enum(['admin', 'editor', 'viewer']);

const createSpaceSchema = z.object({
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,12}$/, 'A chave do espaço deve ter 2 a 12 caracteres alfanuméricos.'),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(400).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  tone: spaceToneSchema.optional(),
  visibility: spaceVisibilitySchema.optional(),
});

const patchSpaceSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(400).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  tone: spaceToneSchema.optional(),
  visibility: spaceVisibilitySchema.optional(),
});

const upsertMemberSchema = z.object({
  userId: z.string().min(1),
  role: spaceMemberRoleSchema.default('editor'),
});

export function createSpacesRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/spaces', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');

    const [allSpaces, allMembers, activePages, workspaceUsers] = await Promise.all([
      db.select().from(docSpaces).orderBy(asc(docSpaces.name)).all(),
      db.select().from(docSpaceMembers).all(),
      db
        .select({ id: docPages.id, spaceId: docPages.spaceId })
        .from(docPages)
        .where(isNull(docPages.trashedAt))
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

    const pageCountBySpace = new Map<string, number>();
    for (const page of activePages) {
      pageCountBySpace.set(page.spaceId, (pageCountBySpace.get(page.spaceId) ?? 0) + 1);
    }

    const memberCountBySpace = new Map<string, number>();
    const myMembershipBySpace = new Map<string, typeof docSpaceMembers.$inferSelect>();
    for (const member of allMembers) {
      memberCountBySpace.set(member.spaceId, (memberCountBySpace.get(member.spaceId) ?? 0) + 1);
      if (member.userId === currentUser.id) {
        myMembershipBySpace.set(member.spaceId, member);
      }
    }

    const visibleSpaces = allSpaces
      .filter((space) => {
        if (currentUser.role === 'admin' || space.visibility === 'workspace') {
          return true;
        }
        return myMembershipBySpace.has(space.id);
      })
      .map((space) => {
        const myMembership = myMembershipBySpace.get(space.id);
        const canAdmin =
          currentUser.role === 'admin' ||
          myMembership?.role === 'admin' ||
          space.createdBy === currentUser.id;
        const canEdit =
          currentUser.role === 'admin' ||
          (space.visibility === 'restricted'
            ? myMembership?.role === 'admin' || myMembership?.role === 'editor'
            : myMembership?.role !== 'viewer');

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
          memberCount: memberCountBySpace.get(space.id) ?? 0,
          canEdit,
          canAdmin,
          createdAt: space.createdAt.toISOString(),
          updatedAt: space.updatedAt.toISOString(),
        };
      });

    return c.json({
      spaces: visibleSpaces,
      workspaceUsers: workspaceUsers.map(serializeUserSummary),
    });
  });

  router.post('/spaces', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createSpaceSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para espaço.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const existing = await db
      .select({ id: docSpaces.id })
      .from(docSpaces)
      .where(eq(docSpaces.key, parsed.data.key))
      .get();

    if (existing) {
      return c.json({ error: 'Já existe um espaço com esta chave.' }, 409);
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
    const homeSlug = slugifyTitle(homeTitle);
    const homeExcerpt = buildExcerpt(homeMarkdown);

    await c.env.DB.batch([
      c.env.DB.prepare(
        'INSERT INTO doc_spaces (id, key, name, description, icon, tone, visibility, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        spaceId,
        parsed.data.key,
        parsed.data.name,
        description,
        icon,
        tone,
        visibility,
        currentUser.id,
        nowMs,
        nowMs,
      ),
      c.env.DB.prepare(
        'INSERT INTO doc_space_members (id, space_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(memberId, spaceId, currentUser.id, 'admin', nowMs),
      c.env.DB.prepare(
        'INSERT INTO doc_pages (id, space_id, parent_id, slug, title, icon, cover_tone, content_markdown, excerpt, status, labels_json, position, version, is_locked, created_by, updated_by, published_at, trashed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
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
        currentUser.id,
        currentUser.id,
        nowMs,
        null,
        nowMs,
        nowMs,
      ),
      c.env.DB.prepare(
        'INSERT INTO doc_page_revisions (id, page_id, version, title, content_markdown, change_summary, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        revisionId,
        homePageId,
        1,
        homeTitle,
        homeMarkdown,
        'Criação do espaço',
        currentUser.id,
        nowMs,
      ),
    ]);

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.space.create',
      targetType: 'doc_space',
      targetId: spaceId,
      status: 'success',
      metadata: {
        key: parsed.data.key,
        name: parsed.data.name,
        visibility,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json(
      {
        space: {
          id: spaceId,
          key: parsed.data.key,
          name: parsed.data.name,
          description,
          icon,
          tone,
          visibility,
          createdBy: currentUser.id,
          pageCount: 1,
          memberCount: 1,
          canEdit: true,
          canAdmin: true,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
        homePageId,
      },
      201,
    );
  });

  router.patch('/spaces/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchSpaceSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const spaceId = c.req.param('id');
    const access = await resolveSpaceAccess(db, spaceId, currentUser);
    if (!access) {
      return c.json({ error: 'Espaço não encontrado.' }, 404);
    }
    if (!access.canAdmin) {
      return c.json({ error: 'Permissão de administrador do espaço necessária.' }, 403);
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

    await db.update(docSpaces).set(updates).where(eq(docSpaces.id, spaceId));
    const updated = await db.select().from(docSpaces).where(eq(docSpaces.id, spaceId)).get();
    const resolved = updated ?? access.space;

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.space.update',
      targetType: 'doc_space',
      targetId: spaceId,
      status: 'success',
      metadata: {
        key: resolved.key,
        name: resolved.name,
        visibility: resolved.visibility,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      space: {
        id: resolved.id,
        key: resolved.key,
        name: resolved.name,
        description: resolved.description,
        icon: resolved.icon,
        tone: resolved.tone,
        visibility: resolved.visibility,
        createdBy: resolved.createdBy,
        canEdit: access.canEdit,
        canAdmin: access.canAdmin,
        createdAt: resolved.createdAt.toISOString(),
        updatedAt: resolved.updatedAt.toISOString(),
      },
    });
  });

  router.get('/spaces/:id/members', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const spaceId = c.req.param('id');
    const access = await resolveSpaceAccess(db, spaceId, currentUser);
    if (!access) {
      return c.json({ error: 'Espaço não encontrado.' }, 404);
    }
    if (!access.canView) {
      return c.json({ error: 'Acesso negado ao espaço.' }, 403);
    }

    const members = await db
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
      .where(eq(docSpaceMembers.spaceId, spaceId))
      .orderBy(asc(users.name))
      .all();

    return c.json({
      members: members.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
      })),
    });
  });

  router.post('/spaces/:id/members', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = upsertMemberSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para membro.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const spaceId = c.req.param('id');
    const access = await resolveSpaceAccess(db, spaceId, currentUser);
    if (!access) {
      return c.json({ error: 'Espaço não encontrado.' }, 404);
    }
    if (!access.canAdmin) {
      return c.json({ error: 'Permissão de administrador do espaço necessária.' }, 403);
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
      .insert(docSpaceMembers)
      .values({
        id: memberId,
        spaceId,
        userId: targetUser.id,
        role: parsed.data.role,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [docSpaceMembers.spaceId, docSpaceMembers.userId],
        set: { role: parsed.data.role },
      });

    const saved = await db
      .select()
      .from(docSpaceMembers)
      .where(and(eq(docSpaceMembers.spaceId, spaceId), eq(docSpaceMembers.userId, targetUser.id)))
      .get();

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.space.member.upsert',
      targetType: 'doc_space',
      targetId: spaceId,
      status: 'success',
      metadata: {
        memberUserId: targetUser.id,
        memberEmail: targetUser.email,
        role: parsed.data.role,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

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

  router.delete('/spaces/:id/members/:userId', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const spaceId = c.req.param('id');
    const targetUserId = c.req.param('userId');
    const access = await resolveSpaceAccess(db, spaceId, currentUser);
    if (!access) {
      return c.json({ error: 'Espaço não encontrado.' }, 404);
    }
    if (!access.canAdmin) {
      return c.json({ error: 'Permissão de administrador do espaço necessária.' }, 403);
    }

    const existingMember = await db
      .select()
      .from(docSpaceMembers)
      .where(and(eq(docSpaceMembers.spaceId, spaceId), eq(docSpaceMembers.userId, targetUserId)))
      .get();
    if (!existingMember) {
      return c.json({ error: 'Membro não encontrado no espaço.' }, 404);
    }

    if (targetUserId === access.space.createdBy) {
      return c.json({ error: 'Não é possível remover o criador do espaço.' }, 400);
    }

    await db.delete(docSpaceMembers).where(eq(docSpaceMembers.id, existingMember.id));

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.space.member.remove',
      targetType: 'doc_space',
      targetId: spaceId,
      status: 'success',
      metadata: {
        memberUserId: targetUserId,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  return router;
}
