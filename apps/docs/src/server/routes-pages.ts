import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  createDb,
  docPageAttachments,
  docPageComments,
  docPageRevisions,
  docPageStars,
  docPages,
  recordAuditLog,
  users,
} from '@inovamail/db';
import {
  buildExcerpt,
  hasCycleInPageTree,
  parseLabelsJson,
  resolveSpaceAccess,
  serializeUserSummary,
  slugifyTitle,
} from './access.ts';
import { getRequestAuditContext } from './authMiddleware.ts';
import { findDocTemplate } from './templates.ts';
import type { HonoAppContext } from './types.ts';

const coverToneSchema = z.enum(['none', 'primary', 'secondary', 'accent', 'success', 'warning']);
const pageStatusSchema = z.enum(['draft', 'published', 'archived']);

const createPageSchema = z.object({
  parentId: z.string().min(1).nullable().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  contentMarkdown: z.string().max(250_000).optional(),
  templateKey: z.string().trim().min(1).max(40).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  coverTone: coverToneSchema.optional(),
  status: pageStatusSchema.optional(),
  labels: z.array(z.string().trim().min(1).max(32)).max(15).optional(),
});

const patchPageSchema = z.object({
  parentId: z.string().min(1).nullable().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  contentMarkdown: z.string().max(250_000).optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  coverTone: coverToneSchema.optional(),
  status: pageStatusSchema.optional(),
  labels: z.array(z.string().trim().min(1).max(32)).max(15).optional(),
  position: z.number().int().min(0).max(100_000).optional(),
  isLocked: z.boolean().optional(),
  changeSummary: z.string().trim().max(200).optional(),
});

function serializePageItem(
  page: typeof docPages.$inferSelect,
  starred: boolean,
  usersMap: Map<string, ReturnType<typeof serializeUserSummary>>,
) {
  return {
    id: page.id,
    spaceId: page.spaceId,
    parentId: page.parentId,
    slug: page.slug,
    title: page.title,
    icon: page.icon,
    coverTone: page.coverTone,
    contentMarkdown: page.contentMarkdown,
    excerpt: page.excerpt,
    status: page.status,
    labels: parseLabelsJson(page.labelsJson),
    position: page.position,
    version: page.version,
    isLocked: page.isLocked,
    starred,
    createdBy: page.createdBy,
    updatedBy: page.updatedBy,
    author: usersMap.get(page.createdBy) ?? null,
    updater: usersMap.get(page.updatedBy) ?? null,
    publishedAt: page.publishedAt ? page.publishedAt.toISOString() : null,
    trashedAt: page.trashedAt ? page.trashedAt.toISOString() : null,
    createdAt: page.createdAt.toISOString(),
    updatedAt: page.updatedAt.toISOString(),
  };
}

export function createPagesRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/spaces/:spaceId/pages', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const spaceId = c.req.param('spaceId');

    const access = await resolveSpaceAccess(db, spaceId, currentUser);
    if (!access) {
      return c.json({ error: 'Espaço não encontrado.' }, 404);
    }
    if (!access.canView) {
      return c.json({ error: 'Acesso negado ao espaço.' }, 403);
    }

    const [activeRows, trashedRows, starRows] = await Promise.all([
      db
        .select()
        .from(docPages)
        .where(and(eq(docPages.spaceId, spaceId), isNull(docPages.trashedAt)))
        .orderBy(asc(docPages.position), asc(docPages.createdAt))
        .all(),
      db
        .select()
        .from(docPages)
        .where(and(eq(docPages.spaceId, spaceId), isNotNull(docPages.trashedAt)))
        .orderBy(desc(docPages.trashedAt))
        .all(),
      db
        .select({ pageId: docPageStars.pageId })
        .from(docPageStars)
        .where(eq(docPageStars.userId, currentUser.id))
        .all(),
    ]);

    const starredSet = new Set(starRows.map((row) => row.pageId));
    const userIds = Array.from(
      new Set([...activeRows, ...trashedRows].flatMap((row) => [row.createdBy, row.updatedBy])),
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

    return c.json({
      pages: activeRows.map((page) => serializePageItem(page, starredSet.has(page.id), usersMap)),
      trashedPages: trashedRows.map((page) =>
        serializePageItem(page, starredSet.has(page.id), usersMap),
      ),
      canEdit: access.canEdit,
      canAdmin: access.canAdmin,
    });
  });

  router.post('/spaces/:spaceId/pages', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createPageSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para página.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const spaceId = c.req.param('spaceId');

    const access = await resolveSpaceAccess(db, spaceId, currentUser);
    if (!access) {
      return c.json({ error: 'Espaço não encontrado.' }, 404);
    }
    if (!access.canEdit) {
      return c.json({ error: 'Sem permissão para criar páginas neste espaço.' }, 403);
    }

    const parentId = parsed.data.parentId ?? null;
    if (parentId) {
      const parentPage = await db
        .select({ id: docPages.id, spaceId: docPages.spaceId, trashedAt: docPages.trashedAt })
        .from(docPages)
        .where(eq(docPages.id, parentId))
        .get();
      if (!parentPage || parentPage.spaceId !== spaceId || parentPage.trashedAt !== null) {
        return c.json({ error: 'Página pai inválida para este espaço.' }, 400);
      }
    }

    const template = parsed.data.templateKey ? findDocTemplate(parsed.data.templateKey) : undefined;
    if (parsed.data.templateKey && !template) {
      return c.json({ error: 'Template não encontrado.' }, 400);
    }

    const title = parsed.data.title ?? template?.defaultTitle ?? 'Nova página sem título';
    const contentMarkdown = parsed.data.contentMarkdown ?? template?.contentMarkdown ?? '';
    const icon = parsed.data.icon ?? template?.icon ?? 'FileText';
    const coverTone = parsed.data.coverTone ?? 'none';
    const status = parsed.data.status ?? 'published';
    const labels = Array.from(new Set(parsed.data.labels ?? template?.labels ?? []));

    const maxPosRow = await db
      .select({ maxPos: sql<number>`coalesce(max(${docPages.position}), -1)` })
      .from(docPages)
      .where(and(eq(docPages.spaceId, spaceId), isNull(docPages.trashedAt)))
      .get();
    const nextPosition = Number(maxPosRow?.maxPos ?? -1) + 1;

    const now = new Date();
    const nowMs = now.getTime();
    const pageId = crypto.randomUUID();
    const revisionId = crypto.randomUUID();
    const slug = slugifyTitle(title);
    const excerpt = buildExcerpt(contentMarkdown);
    const publishedAtMs = status === 'published' ? nowMs : null;

    await c.env.DB.batch([
      c.env.DB.prepare(
        'INSERT INTO doc_pages (id, space_id, parent_id, slug, title, icon, cover_tone, content_markdown, excerpt, status, labels_json, position, version, is_locked, created_by, updated_by, published_at, trashed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        pageId,
        spaceId,
        parentId,
        slug,
        title,
        icon,
        coverTone,
        contentMarkdown,
        excerpt,
        status,
        JSON.stringify(labels),
        nextPosition,
        1,
        0,
        currentUser.id,
        currentUser.id,
        publishedAtMs,
        null,
        nowMs,
        nowMs,
      ),
      c.env.DB.prepare(
        'INSERT INTO doc_page_revisions (id, page_id, version, title, content_markdown, change_summary, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        revisionId,
        pageId,
        1,
        title,
        contentMarkdown,
        template ? `Criado a partir do template ${template.name}` : 'Versão inicial',
        currentUser.id,
        nowMs,
      ),
    ]);

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.page.create',
      targetType: 'doc_page',
      targetId: pageId,
      status: 'success',
      metadata: {
        spaceId,
        title,
        status,
        templateKey: template?.key ?? null,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    const createdPage = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!createdPage) {
      return c.json({ error: 'Falha ao carregar página criada.' }, 500);
    }

    const usersMap = new Map([[currentUser.id, serializeUserSummary(currentUser)]]);
    return c.json(
      {
        page: serializePageItem(createdPage, false, usersMap),
      },
      201,
    );
  });

  router.get('/pages/:id', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canView) {
      return c.json({ error: 'Acesso negado à página.' }, 403);
    }

    const [spacePages, starRow, revisionRows, commentRows, attachmentRows] = await Promise.all([
      db
        .select({
          id: docPages.id,
          parentId: docPages.parentId,
          title: docPages.title,
          icon: docPages.icon,
          trashedAt: docPages.trashedAt,
        })
        .from(docPages)
        .where(eq(docPages.spaceId, page.spaceId))
        .all(),
      db
        .select({ id: docPageStars.id })
        .from(docPageStars)
        .where(and(eq(docPageStars.pageId, pageId), eq(docPageStars.userId, currentUser.id)))
        .get(),
      db
        .select()
        .from(docPageRevisions)
        .where(eq(docPageRevisions.pageId, pageId))
        .orderBy(desc(docPageRevisions.version))
        .all(),
      db
        .select()
        .from(docPageComments)
        .where(eq(docPageComments.pageId, pageId))
        .orderBy(asc(docPageComments.createdAt))
        .all(),
      db
        .select()
        .from(docPageAttachments)
        .where(eq(docPageAttachments.pageId, pageId))
        .orderBy(desc(docPageAttachments.createdAt))
        .all(),
    ]);

    const pageLookup = new Map(spacePages.map((item) => [item.id, item]));
    const breadcrumbs: Array<{ id: string; title: string; icon: string }> = [];
    const seen = new Set<string>();
    let cursorId: string | null = page.id;
    while (cursorId && !seen.has(cursorId)) {
      seen.add(cursorId);
      const node = pageLookup.get(cursorId);
      if (!node) break;
      breadcrumbs.unshift({ id: node.id, title: node.title, icon: node.icon });
      cursorId = node.parentId;
    }

    const userIds = Array.from(
      new Set([
        page.createdBy,
        page.updatedBy,
        ...revisionRows.map((item) => item.authorId),
        ...commentRows.flatMap((item) =>
          item.resolvedBy ? [item.authorId, item.resolvedBy] : [item.authorId],
        ),
        ...attachmentRows.map((item) => item.uploadedBy),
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

    const canManageLock =
      currentUser.role === 'admin' || access.canAdmin || page.createdBy === currentUser.id;
    const canEditThisPage = access.canEdit && (!page.isLocked || canManageLock);

    return c.json({
      page: serializePageItem(page, Boolean(starRow), usersMap),
      space: {
        id: access.space.id,
        key: access.space.key,
        name: access.space.name,
        tone: access.space.tone,
      },
      breadcrumbs,
      canEdit: canEditThisPage,
      canAdmin: access.canAdmin,
      canManageLock,
      revisions: revisionRows.map((rev) => ({
        id: rev.id,
        pageId: rev.pageId,
        version: rev.version,
        title: rev.title,
        contentMarkdown: rev.contentMarkdown,
        changeSummary: rev.changeSummary,
        authorId: rev.authorId,
        author: usersMap.get(rev.authorId) ?? null,
        createdAt: rev.createdAt.toISOString(),
      })),
      comments: commentRows.map((comment) => ({
        id: comment.id,
        pageId: comment.pageId,
        authorId: comment.authorId,
        author: usersMap.get(comment.authorId) ?? null,
        anchorText: comment.anchorText,
        body: comment.body,
        resolved: comment.resolved,
        resolvedBy: comment.resolvedBy,
        resolver: comment.resolvedBy ? (usersMap.get(comment.resolvedBy) ?? null) : null,
        createdAt: comment.createdAt.toISOString(),
        updatedAt: comment.updatedAt.toISOString(),
      })),
      attachments: attachmentRows.map((att) => ({
        id: att.id,
        pageId: att.pageId,
        filename: att.filename,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        uploadedBy: att.uploadedBy,
        uploader: usersMap.get(att.uploadedBy) ?? null,
        createdAt: att.createdAt.toISOString(),
      })),
    });
  });

  router.patch('/pages/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchPageSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para página.', issues: parsed.error.issues }, 400);
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }
    if (page.trashedAt !== null) {
      return c.json({ error: 'Restaure a página da lixeira antes de editar.' }, 400);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para editar páginas neste espaço.' }, 403);
    }

    const canManageLock =
      currentUser.role === 'admin' || access.canAdmin || page.createdBy === currentUser.id;
    if (page.isLocked && !canManageLock) {
      return c.json({ error: 'Página bloqueada para edição.' }, 403);
    }
    if (
      parsed.data.isLocked !== undefined &&
      parsed.data.isLocked !== page.isLocked &&
      !canManageLock
    ) {
      return c.json({ error: 'Apenas o autor ou administrador pode alterar o bloqueio.' }, 403);
    }

    if (parsed.data.parentId !== undefined && parsed.data.parentId !== page.parentId) {
      if (parsed.data.parentId !== null) {
        const parentRow = await db
          .select({ id: docPages.id, spaceId: docPages.spaceId, trashedAt: docPages.trashedAt })
          .from(docPages)
          .where(eq(docPages.id, parsed.data.parentId))
          .get();
        if (!parentRow || parentRow.spaceId !== page.spaceId || parentRow.trashedAt !== null) {
          return c.json({ error: 'Página pai inválida para este espaço.' }, 400);
        }
        const cyclic = await hasCycleInPageTree(db, page.spaceId, page.id, parsed.data.parentId);
        if (cyclic) {
          return c.json(
            {
              error:
                'Não é possível mover uma página para dentro de si mesma ou de suas subpáginas.',
            },
            400,
          );
        }
      }
    }

    const nextTitle = parsed.data.title ?? page.title;
    const nextContent = parsed.data.contentMarkdown ?? page.contentMarkdown;
    const contentChanged = nextTitle !== page.title || nextContent !== page.contentMarkdown;
    const nextVersion = contentChanged ? page.version + 1 : page.version;
    const nextStatus = parsed.data.status ?? page.status;
    const now = new Date();
    const publishedAt = nextStatus === 'published' && !page.publishedAt ? now : page.publishedAt;

    await db
      .update(docPages)
      .set({
        parentId: parsed.data.parentId !== undefined ? parsed.data.parentId : page.parentId,
        slug: slugifyTitle(nextTitle),
        title: nextTitle,
        icon: parsed.data.icon ?? page.icon,
        coverTone: parsed.data.coverTone ?? page.coverTone,
        contentMarkdown: nextContent,
        excerpt: buildExcerpt(nextContent),
        status: nextStatus,
        labelsJson:
          parsed.data.labels !== undefined
            ? JSON.stringify(Array.from(new Set(parsed.data.labels)))
            : page.labelsJson,
        position: parsed.data.position ?? page.position,
        version: nextVersion,
        isLocked: parsed.data.isLocked ?? page.isLocked,
        updatedBy: currentUser.id,
        publishedAt,
        updatedAt: now,
      })
      .where(eq(docPages.id, pageId));

    if (contentChanged) {
      await db.insert(docPageRevisions).values({
        id: crypto.randomUUID(),
        pageId,
        version: nextVersion,
        title: nextTitle,
        contentMarkdown: nextContent,
        changeSummary: parsed.data.changeSummary ?? 'Atualização de conteúdo',
        authorId: currentUser.id,
        createdAt: now,
      });
    }

    const [updatedPage, starRow] = await Promise.all([
      db.select().from(docPages).where(eq(docPages.id, pageId)).get(),
      db
        .select({ id: docPageStars.id })
        .from(docPageStars)
        .where(and(eq(docPageStars.pageId, pageId), eq(docPageStars.userId, currentUser.id)))
        .get(),
    ]);
    const resolved = updatedPage ?? page;
    const usersMap = new Map([[currentUser.id, serializeUserSummary(currentUser)]]);

    return c.json({
      page: serializePageItem(resolved, Boolean(starRow), usersMap),
    });
  });

  router.post('/pages/:id/star', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canView) {
      return c.json({ error: 'Acesso negado à página.' }, 403);
    }

    const existingStar = await db
      .select({ id: docPageStars.id })
      .from(docPageStars)
      .where(and(eq(docPageStars.pageId, pageId), eq(docPageStars.userId, currentUser.id)))
      .get();

    if (existingStar) {
      await db.delete(docPageStars).where(eq(docPageStars.id, existingStar.id));
      return c.json({ starred: false });
    }

    await db.insert(docPageStars).values({
      id: crypto.randomUUID(),
      pageId,
      userId: currentUser.id,
      createdAt: new Date(),
    });
    return c.json({ starred: true });
  });

  router.post('/pages/:id/trash', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para mover página para a lixeira.' }, 403);
    }

    const canManageLock =
      currentUser.role === 'admin' || access.canAdmin || page.createdBy === currentUser.id;
    if (page.isLocked && !canManageLock) {
      return c.json({ error: 'Página bloqueada não pode ser movida para a lixeira.' }, 403);
    }

    const now = new Date();
    await db
      .update(docPages)
      .set({ trashedAt: now, updatedBy: currentUser.id, updatedAt: now })
      .where(eq(docPages.id, pageId));

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.page.trash',
      targetType: 'doc_page',
      targetId: pageId,
      status: 'success',
      metadata: { spaceId: page.spaceId, title: page.title },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  router.post('/pages/:id/restore', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para restaurar página.' }, 403);
    }

    let nextParentId = page.parentId;
    if (nextParentId) {
      const parentRow = await db
        .select({ id: docPages.id, trashedAt: docPages.trashedAt })
        .from(docPages)
        .where(eq(docPages.id, nextParentId))
        .get();
      if (!parentRow || parentRow.trashedAt !== null) {
        nextParentId = null;
      }
    }

    await db
      .update(docPages)
      .set({
        parentId: nextParentId,
        trashedAt: null,
        updatedBy: currentUser.id,
        updatedAt: new Date(),
      })
      .where(eq(docPages.id, pageId));

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.page.restore',
      targetType: 'doc_page',
      targetId: pageId,
      status: 'success',
      metadata: { spaceId: page.spaceId, title: page.title },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  router.delete('/pages/:id', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }
    if (page.trashedAt === null) {
      return c.json({ error: 'Mova a página para a lixeira antes de excluir em definitivo.' }, 400);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para excluir página.' }, 403);
    }

    const attachmentRows = await db
      .select({ r2Key: docPageAttachments.r2Key })
      .from(docPageAttachments)
      .where(eq(docPageAttachments.pageId, pageId))
      .all();

    if (attachmentRows.length > 0) {
      await Promise.all(attachmentRows.map((item) => c.env.BUCKET.delete(item.r2Key)));
    }

    await db.delete(docPages).where(eq(docPages.id, pageId));

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.page.delete',
      targetType: 'doc_page',
      targetId: pageId,
      status: 'success',
      metadata: { spaceId: page.spaceId, title: page.title },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  router.get('/pages/:id/revisions', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canView) {
      return c.json({ error: 'Acesso negado à página.' }, 403);
    }

    const revisionRows = await db
      .select()
      .from(docPageRevisions)
      .where(eq(docPageRevisions.pageId, pageId))
      .orderBy(desc(docPageRevisions.version))
      .all();

    const authorIds = Array.from(new Set(revisionRows.map((row) => row.authorId)));
    const authorRows =
      authorIds.length > 0
        ? await db
            .select({
              id: users.id,
              email: users.email,
              name: users.name,
              role: users.role,
              status: users.status,
            })
            .from(users)
            .where(inArray(users.id, authorIds))
            .all()
        : [];
    const usersMap = new Map(authorRows.map((u) => [u.id, serializeUserSummary(u)]));

    return c.json({
      revisions: revisionRows.map((rev) => ({
        id: rev.id,
        pageId: rev.pageId,
        version: rev.version,
        title: rev.title,
        contentMarkdown: rev.contentMarkdown,
        changeSummary: rev.changeSummary,
        authorId: rev.authorId,
        author: usersMap.get(rev.authorId) ?? null,
        createdAt: rev.createdAt.toISOString(),
      })),
    });
  });

  router.post('/pages/:id/revisions/:version/restore', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');
    const targetVersion = Number.parseInt(c.req.param('version'), 10);
    if (!Number.isFinite(targetVersion) || targetVersion < 1) {
      return c.json({ error: 'Versão inválida.' }, 400);
    }

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }
    if (page.trashedAt !== null) {
      return c.json({ error: 'Restaure a página da lixeira antes de restaurar revisão.' }, 400);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para restaurar revisão.' }, 403);
    }

    const canManageLock =
      currentUser.role === 'admin' || access.canAdmin || page.createdBy === currentUser.id;
    if (page.isLocked && !canManageLock) {
      return c.json({ error: 'Página bloqueada para edição.' }, 403);
    }

    const targetRevision = await db
      .select()
      .from(docPageRevisions)
      .where(and(eq(docPageRevisions.pageId, pageId), eq(docPageRevisions.version, targetVersion)))
      .get();
    if (!targetRevision) {
      return c.json({ error: 'Revisão não encontrada.' }, 404);
    }

    const nextVersion = page.version + 1;
    const now = new Date();
    const nowMs = now.getTime();
    const revisionId = crypto.randomUUID();
    const excerpt = buildExcerpt(targetRevision.contentMarkdown);
    const slug = slugifyTitle(targetRevision.title);

    await c.env.DB.batch([
      c.env.DB.prepare(
        'UPDATE doc_pages SET title = ?, slug = ?, content_markdown = ?, excerpt = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ?',
      ).bind(
        targetRevision.title,
        slug,
        targetRevision.contentMarkdown,
        excerpt,
        nextVersion,
        currentUser.id,
        nowMs,
        pageId,
      ),
      c.env.DB.prepare(
        'INSERT INTO doc_page_revisions (id, page_id, version, title, content_markdown, change_summary, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        revisionId,
        pageId,
        nextVersion,
        targetRevision.title,
        targetRevision.contentMarkdown,
        `Restaurado da versão v${targetVersion}`,
        currentUser.id,
        nowMs,
      ),
    ]);

    await recordAuditLog(db, {
      actorUserId: currentUser.id,
      actorEmail: currentUser.email,
      action: 'docs.page.revision.restore',
      targetType: 'doc_page',
      targetId: pageId,
      status: 'success',
      metadata: { restoredVersion: targetVersion, newVersion: nextVersion },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true, version: nextVersion });
  });

  return router;
}
