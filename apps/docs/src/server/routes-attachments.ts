import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createDb, docPageAttachments, docPages } from '@inovamail/db';
import { sanitizeFilename } from '@inovamail/drive';
import { resolveSpaceAccess, serializeUserSummary } from './access.ts';
import type { HonoAppContext } from './types.ts';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export function createAttachmentsRoutes() {
  const router = new Hono<HonoAppContext>();

  router.post('/pages/:id/attachments', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const pageId = c.req.param('id');

    const page = await db.select().from(docPages).where(eq(docPages.id, pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }
    if (page.trashedAt !== null) {
      return c.json({ error: 'Não é possível anexar arquivos a páginas na lixeira.' }, 400);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para enviar anexos.' }, 403);
    }

    const formData = await c.req.formData().catch(() => null);
    const uploaded = formData?.get('file');
    if (!(uploaded instanceof File)) {
      return c.json({ error: 'Envie um arquivo no campo file.' }, 400);
    }
    if (uploaded.size === 0) {
      return c.json({ error: 'Arquivo vazio não permitido.' }, 400);
    }
    if (uploaded.size > MAX_ATTACHMENT_BYTES) {
      return c.json({ error: 'Tamanho máximo por anexo é 10 MB.' }, 400);
    }

    const attachmentId = crypto.randomUUID();
    const filename = sanitizeFilename(uploaded.name);
    const mimeType = uploaded.type || 'application/octet-stream';
    const r2Key = `docs/attachments/${page.spaceId}/${page.id}/${attachmentId}-${filename}`;
    const bytes = await uploaded.arrayBuffer();

    await c.env.BUCKET.put(r2Key, bytes, {
      httpMetadata: { contentType: mimeType },
    });

    const now = new Date();
    await db.insert(docPageAttachments).values({
      id: attachmentId,
      pageId,
      uploadedBy: currentUser.id,
      filename,
      mimeType,
      sizeBytes: bytes.byteLength,
      r2Key,
      createdAt: now,
    });

    return c.json(
      {
        attachment: {
          id: attachmentId,
          pageId,
          filename,
          mimeType,
          sizeBytes: bytes.byteLength,
          uploadedBy: currentUser.id,
          uploader: serializeUserSummary(currentUser),
          createdAt: now.toISOString(),
        },
      },
      201,
    );
  });

  router.get('/attachments/:attachmentId/download', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const attachmentId = c.req.param('attachmentId');

    const attachment = await db
      .select()
      .from(docPageAttachments)
      .where(eq(docPageAttachments.id, attachmentId))
      .get();
    if (!attachment) {
      return c.json({ error: 'Anexo não encontrado.' }, 404);
    }

    const page = await db.select().from(docPages).where(eq(docPages.id, attachment.pageId)).get();
    if (!page) {
      return c.json({ error: 'Página do anexo não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canView) {
      return c.json({ error: 'Acesso negado ao anexo.' }, 403);
    }

    const object = await c.env.BUCKET.get(attachment.r2Key);
    if (!object) {
      return c.json({ error: 'Arquivo não encontrado no armazenamento R2.' }, 404);
    }

    const safeHeaderName = attachment.filename.replace(/["\r\n]/g, '_');
    const headers = new Headers();
    headers.set('content-type', attachment.mimeType || 'application/octet-stream');
    headers.set('content-disposition', `attachment; filename="${safeHeaderName}"`);
    headers.set('x-content-type-options', 'nosniff');

    return new Response(object.body, { status: 200, headers });
  });

  router.delete('/attachments/:attachmentId', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const attachmentId = c.req.param('attachmentId');

    const attachment = await db
      .select()
      .from(docPageAttachments)
      .where(eq(docPageAttachments.id, attachmentId))
      .get();
    if (!attachment) {
      return c.json({ error: 'Anexo não encontrado.' }, 404);
    }

    const page = await db.select().from(docPages).where(eq(docPages.id, attachment.pageId)).get();
    if (!page) {
      return c.json({ error: 'Página não encontrada.' }, 404);
    }

    const access = await resolveSpaceAccess(db, page.spaceId, currentUser);
    if (!access || !access.canEdit) {
      return c.json({ error: 'Sem permissão para remover este anexo.' }, 403);
    }

    await c.env.BUCKET.delete(attachment.r2Key);
    await db.delete(docPageAttachments).where(eq(docPageAttachments.id, attachmentId));
    return c.json({ ok: true });
  });

  return router;
}
