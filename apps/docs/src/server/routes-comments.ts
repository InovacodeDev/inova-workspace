import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { createDb, docPageComments, docPages } from '@inovamail/db';
import { resolveSpaceAccess, serializeUserSummary } from './access.ts';
import type { HonoAppContext } from './types.ts';

const createCommentSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  anchorText: z.string().trim().max(300).optional(),
});

const patchCommentSchema = z.object({
  body: z.string().trim().min(1).max(4000).optional(),
  resolved: z.boolean().optional(),
});

export function createCommentsRoutes() {
  const router = new Hono<HonoAppContext>();

  router.post('/pages/:id/comments', async (c) => {
    const payload: unknown = await c.req.json().catch(() => null);
    const parsed = createCommentSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json({ error: 'Comentário inválido.', issues: parsed.error.issues }, 400);
    }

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

    const now = new Date();
    const commentId = crypto.randomUUID();
    const anchorText = parsed.data.anchorText ?? '';

    await db.insert(docPageComments).values({
      id: commentId,
      pageId,
      authorId: currentUser.id,
      anchorText,
      body: parsed.data.body,
      resolved: false,
      resolvedBy: null,
      createdAt: now,
      updatedAt: now,
    });

    return c.json(
      {
        comment: {
          id: commentId,
          pageId,
          authorId: currentUser.id,
          author: serializeUserSummary(currentUser),
          anchorText,
          body: parsed.data.body,
          resolved: false,
          resolvedBy: null,
          resolver: null,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      },
      201,
    );
  });

  router.patch('/comments/:commentId', async (c) => {
    const payload: unknown = await c.req.json().catch(() => null);
    const parsed = patchCommentSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para comentário.', issues: parsed.error.issues },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const commentId = c.req.param('commentId');

    const comment = await db
      .select()
      .from(docPageComments)
      .where(eq(docPageComments.id, commentId))
      .get();
    if (!comment) {
      return c.json({ error: 'Comentário não encontrado.' }, 404);
    }

    const page = await db.select().from(docPages).where(eq(docPages.id, comment.pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canView) {
      return c.json({ error: 'Acesso negado ao comentário.' }, 403);
    }

    if (
      parsed.data.body !== undefined &&
      comment.authorId !== currentUser.id &&
      currentUser.role !== 'admin'
    ) {
      return c.json({ error: 'Apenas o autor pode editar o texto do comentário.' }, 403);
    }

    const now = new Date();
    const updates: Partial<typeof docPageComments.$inferInsert> = {
      updatedAt: now,
    };
    if (parsed.data.body !== undefined) {
      updates.body = parsed.data.body;
    }
    if (parsed.data.resolved !== undefined) {
      updates.resolved = parsed.data.resolved;
      updates.resolvedBy = parsed.data.resolved ? currentUser.id : null;
    }

    await db.update(docPageComments).set(updates).where(eq(docPageComments.id, commentId));
    const updated = await db
      .select()
      .from(docPageComments)
      .where(eq(docPageComments.id, commentId))
      .get();
    const resolved = updated ?? comment;

    return c.json({
      comment: {
        id: resolved.id,
        pageId: resolved.pageId,
        authorId: resolved.authorId,
        anchorText: resolved.anchorText,
        body: resolved.body,
        resolved: resolved.resolved,
        resolvedBy: resolved.resolvedBy,
        createdAt: resolved.createdAt.toISOString(),
        updatedAt: resolved.updatedAt.toISOString(),
      },
    });
  });

  router.delete('/comments/:commentId', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const commentId = c.req.param('commentId');

    const comment = await db
      .select()
      .from(docPageComments)
      .where(eq(docPageComments.id, commentId))
      .get();
    if (!comment) {
      return c.json({ error: 'Comentário não encontrado.' }, 404);
    }

    const page = await db.select().from(docPages).where(eq(docPages.id, comment.pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access) {
      return c.json({ error: 'Espaço não encontrado.' }, 404);
    }

    const canDelete =
      comment.authorId === currentUser.id || access.canAdmin || currentUser.role === 'admin';
    if (!canDelete) {
      return c.json({ error: 'Sem permissão para remover este comentário.' }, 403);
    }

    await db.delete(docPageComments).where(eq(docPageComments.id, commentId));
    return c.json({ ok: true });
  });

  return router;
}
