import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  attachments,
  createDb,
  eventAttendees,
  events,
  labels,
  mailboxMembers,
  mailboxes,
  messageLabels,
  messages,
  threads,
  userSettings,
} from '@inovamail/db';
import {
  buildRawEmailR2Key,
  buildSimpleRfc822,
  buildSnippet,
  parseRawEmail,
  stripUnsafeHtml,
} from '@inovamail/mail';
import { ensureProvisionedUser } from './provisioning.ts';
import type { HonoAppContext, WorkerEnv } from './types.ts';

const patchThreadSchema = z.object({
  folder: z.enum(['inbox', 'snoozed', 'sent', 'drafts', 'archive', 'spam', 'trash']).optional(),
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  snoozedUntil: z.number().nullable().optional(),
  addLabelId: z.string().min(1).optional(),
  removeLabelId: z.string().min(1).optional(),
});

const draftSchema = z.object({
  id: z.string().optional(),
  to: z.array(z.string().email()).default([]),
  cc: z.array(z.string().email()).default([]),
  subject: z.string().max(300).default(''),
  bodyText: z.string().default(''),
});

const sendMailSchema = z.object({
  to: z.array(z.string().email()).min(1).max(50),
  cc: z.array(z.string().email()).max(50).default([]),
  subject: z.string().min(1).max(300),
  bodyText: z.string().min(1),
  inReplyTo: z.string().optional(),
  threadId: z.string().optional(),
  draftId: z.string().optional(),
});

const createLabelSchema = z.object({
  name: z.string().min(1).max(40),
  tone: z
    .enum(['secondary', 'primary', 'success', 'warning', 'danger', 'accent'])
    .default('secondary'),
});

async function resolveUserMailboxes(env: WorkerEnv, userId: string): Promise<string[]> {
  const db = createDb(env.DB);
  const rows = await db
    .select({ mailboxId: mailboxMembers.mailboxId })
    .from(mailboxMembers)
    .where(eq(mailboxMembers.userId, userId))
    .all();
  return rows.map((row) => row.mailboxId);
}

async function wakeExpiredSnoozedMessages(env: WorkerEnv, mailboxIds: string[]): Promise<void> {
  if (mailboxIds.length === 0) {
    return;
  }
  const db = createDb(env.DB);
  await db
    .update(messages)
    .set({ folder: 'inbox', snoozedUntil: null })
    .where(
      and(
        inArray(messages.mailboxId, mailboxIds),
        eq(messages.folder, 'snoozed'),
        lte(messages.snoozedUntil, new Date()),
      ),
    );
}

export function createMailRoutes() {
  const mail = new Hono<HonoAppContext>();

  mail.get('/mail/threads', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const mailboxIds = await resolveUserMailboxes(c.env, user.id);
    if (mailboxIds.length === 0) {
      return c.json({
        threads: [],
        counts: {
          inboxUnread: 0,
          primaryUnread: 0,
          updatesUnread: 0,
          promotionsUnread: 0,
          snoozed: 0,
          drafts: 0,
          spam: 0,
        },
        labels: [],
      });
    }

    await wakeExpiredSnoozedMessages(c.env, mailboxIds);

    const db = createDb(c.env.DB);
    const allMessages = await db
      .select()
      .from(messages)
      .where(inArray(messages.mailboxId, mailboxIds))
      .orderBy(desc(messages.receivedAt))
      .all();

    const userLabels = await db.select().from(labels).where(eq(labels.userId, user.id)).all();
    const labelMap = new Map(userLabels.map((item) => [item.id, item]));

    const msgIds = allMessages.map((msg) => msg.id);
    const msgLabelRows =
      msgIds.length > 0
        ? await db
            .select()
            .from(messageLabels)
            .where(inArray(messageLabels.messageId, msgIds))
            .all()
        : [];
    const attRows =
      msgIds.length > 0
        ? await db
            .select({ id: attachments.id, messageId: attachments.messageId })
            .from(attachments)
            .where(inArray(attachments.messageId, msgIds))
            .all()
        : [];

    const labelsByMsg = new Map<string, Array<{ id: string; name: string; tone: string }>>();
    for (const row of msgLabelRows) {
      const lbl = labelMap.get(row.labelId);
      if (!lbl) continue;
      const list = labelsByMsg.get(row.messageId) ?? [];
      list.push({ id: lbl.id, name: lbl.name, tone: lbl.tone });
      labelsByMsg.set(row.messageId, list);
    }

    const attCountByMsg = new Map<string, number>();
    for (const row of attRows) {
      attCountByMsg.set(row.messageId, (attCountByMsg.get(row.messageId) ?? 0) + 1);
    }

    const counts = {
      inboxUnread: 0,
      primaryUnread: 0,
      updatesUnread: 0,
      promotionsUnread: 0,
      snoozed: 0,
      drafts: 0,
      spam: 0,
    };

    for (const msg of allMessages) {
      if (msg.folder === 'inbox' && !msg.isRead) {
        counts.inboxUnread += 1;
        if (msg.category === 'primary') counts.primaryUnread += 1;
        if (msg.category === 'updates') counts.updatesUnread += 1;
        if (msg.category === 'promotions') counts.promotionsUnread += 1;
      }
      if (msg.folder === 'snoozed') counts.snoozed += 1;
      if (msg.folder === 'drafts') counts.drafts += 1;
      if (msg.folder === 'spam') counts.spam += 1;
    }

    const folder = c.req.query('folder') ?? 'inbox';
    const category = c.req.query('category');
    const labelId = c.req.query('labelId');
    const starredOnly = c.req.query('starred') === 'true';
    const unreadOnly = c.req.query('unread') === 'true';
    const hasAttachmentOnly = c.req.query('hasAttachment') === 'true';
    const query = (c.req.query('q') ?? '').trim().toLowerCase();

    const grouped = new Map<
      string,
      {
        threadId: string;
        latest: (typeof allMessages)[number];
        messageCount: number;
        anyUnread: boolean;
        anyStarred: boolean;
        attachmentCount: number;
        labels: Array<{ id: string; name: string; tone: string }>;
      }
    >();

    for (const msg of allMessages) {
      const msgAtts = attCountByMsg.get(msg.id) ?? 0;
      const msgLabels = labelsByMsg.get(msg.id) ?? [];
      const existing = grouped.get(msg.threadId);
      if (!existing) {
        grouped.set(msg.threadId, {
          threadId: msg.threadId,
          latest: msg,
          messageCount: 1,
          anyUnread: !msg.isRead,
          anyStarred: msg.isStarred,
          attachmentCount: msgAtts,
          labels: [...msgLabels],
        });
      } else {
        existing.messageCount += 1;
        if (!msg.isRead) existing.anyUnread = true;
        if (msg.isStarred) existing.anyStarred = true;
        existing.attachmentCount += msgAtts;
        for (const lbl of msgLabels) {
          if (!existing.labels.some((item) => item.id === lbl.id)) {
            existing.labels.push(lbl);
          }
        }
      }
    }

    const filtered = Array.from(grouped.values()).filter((item) => {
      if (starredOnly) {
        if (!item.anyStarred || item.latest.folder === 'trash' || item.latest.folder === 'spam') {
          return false;
        }
      } else if (labelId) {
        if (
          !item.labels.some((lbl) => lbl.id === labelId) ||
          item.latest.folder === 'trash' ||
          item.latest.folder === 'spam'
        ) {
          return false;
        }
      } else if (item.latest.folder !== folder) {
        return false;
      }

      if (folder === 'inbox' && !starredOnly && !labelId && category) {
        if (item.latest.category !== category) {
          return false;
        }
      }

      if (unreadOnly && !item.anyUnread) return false;
      if (hasAttachmentOnly && item.attachmentCount === 0) return false;

      if (query) {
        const haystack =
          `${item.latest.fromName} ${item.latest.fromAddr} ${item.latest.subject} ${item.latest.snippet} ${item.latest.bodyText}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }

      return true;
    });

    return c.json({
      threads: filtered.map((item) => ({
        id: item.threadId,
        subject: item.latest.subject,
        lastMessageAt: item.latest.receivedAt.toISOString(),
        messageCount: item.messageCount,
        isRead: !item.anyUnread,
        isStarred: item.anyStarred,
        folder: item.latest.folder,
        category: item.latest.category,
        fromName: item.latest.fromName || item.latest.fromAddr,
        fromAddr: item.latest.fromAddr,
        snippet: item.latest.snippet,
        attachmentCount: item.attachmentCount,
        labels: item.labels,
        inviteEventId: item.latest.inviteEventId,
      })),
      counts,
      labels: userLabels,
    });
  });

  mail.get('/mail/threads/:id', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const mailboxIds = await resolveUserMailboxes(c.env, user.id);
    const threadId = c.req.param('id');
    const db = createDb(c.env.DB);

    const thread = await db.select().from(threads).where(eq(threads.id, threadId)).get();
    if (!thread || !mailboxIds.includes(thread.mailboxId)) {
      return c.json({ error: 'Thread not found' }, 404);
    }

    const settings = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, user.id))
      .get();

    if (settings?.markReadOnOpen) {
      await db.update(messages).set({ isRead: true }).where(eq(messages.threadId, threadId));
    }

    const threadMessages = await db
      .select()
      .from(messages)
      .where(eq(messages.threadId, threadId))
      .orderBy(messages.receivedAt)
      .all();

    const msgIds = threadMessages.map((msg) => msg.id);
    const attRows =
      msgIds.length > 0
        ? await db.select().from(attachments).where(inArray(attachments.messageId, msgIds)).all()
        : [];
    const labelJoinRows =
      msgIds.length > 0
        ? await db
            .select({
              messageId: messageLabels.messageId,
              id: labels.id,
              name: labels.name,
              tone: labels.tone,
            })
            .from(messageLabels)
            .innerJoin(labels, eq(messageLabels.labelId, labels.id))
            .where(inArray(messageLabels.messageId, msgIds))
            .all()
        : [];

    const inviteId = threadMessages.find((msg) => msg.inviteEventId)?.inviteEventId ?? null;
    let inviteEvent = null;
    if (inviteId) {
      const evt = await db.select().from(events).where(eq(events.id, inviteId)).get();
      if (evt) {
        const attendees = await db
          .select()
          .from(eventAttendees)
          .where(eq(eventAttendees.eventId, evt.id))
          .all();
        inviteEvent = {
          id: evt.id,
          title: evt.title,
          startsAt: evt.startsAt.toISOString(),
          endsAt: evt.endsAt.toISOString(),
          location: evt.location,
          meetingUrl: evt.meetingUrl,
          myRsvp: evt.myRsvp,
          attendees,
        };
      }
    }

    const resolvedMessages = await Promise.all(
      threadMessages.map(async (msg) => {
        let sourceHtml = msg.bodyHtml;
        if (
          sourceHtml &&
          !sourceHtml.toLowerCase().includes('<style') &&
          msg.rawR2Key &&
          !msg.rawR2Key.startsWith('seed/') &&
          c.env.BUCKET
        ) {
          const rawObj = await c.env.BUCKET.get(msg.rawR2Key).catch(() => null);
          if (rawObj) {
            const parsed = await parseRawEmail(await rawObj.arrayBuffer()).catch(() => null);
            if (parsed?.html) {
              sourceHtml = parsed.html;
            }
          }
        }

        let cleanHtml = sourceHtml ? stripUnsafeHtml(sourceHtml) : '';
        const msgAttachments = attRows.filter((att) => att.messageId === msg.id);

        for (const att of msgAttachments) {
          if (!att.contentId) continue;
          const cid = att.contentId.replace(/^<|>$/g, '').trim();
          if (!cid) continue;
          const escapedCid = cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const cidRegex = new RegExp(`(["'])cid:${escapedCid}\\1`, 'gi');
          cleanHtml = cleanHtml.replace(
            cidRegex,
            `$1/api/v1/mail/attachments/${att.id}?inline=1$1`,
          );
        }

        return {
          id: msg.id,
          fromName: msg.fromName || msg.fromAddr,
          fromAddr: msg.fromAddr,
          to: JSON.parse(msg.toJson) as string[],
          cc: JSON.parse(msg.ccJson) as string[],
          subject: msg.subject,
          bodyText: msg.bodyText,
          bodyHtml: cleanHtml,
          hasExternalImages:
            /<img\b[^>]*src\s*=\s*["']https?:/i.test(cleanHtml) ||
            /background\s*=\s*["']https?:/i.test(cleanHtml) ||
            /url\(\s*["']?https?:/i.test(cleanHtml),
          folder: msg.folder,
          category: msg.category,
          isRead: settings?.markReadOnOpen ? true : msg.isRead,
          isStarred: msg.isStarred,
          internetMessageId: msg.internetMessageId,
          receivedAt: msg.receivedAt.toISOString(),
          attachments: msgAttachments.map((att) => ({
            id: att.id,
            filename: att.filename,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            disposition: att.disposition,
          })),
          labels: labelJoinRows
            .filter((row) => row.messageId === msg.id)
            .map((row) => ({ id: row.id, name: row.name, tone: row.tone })),
        };
      }),
    );

    return c.json({
      thread: {
        id: thread.id,
        subject: thread.subject,
        messageCount: thread.messageCount,
      },
      messages: resolvedMessages,
      inviteEvent,
    });
  });

  mail.patch('/mail/threads/:id', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = patchThreadSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const mailboxIds = await resolveUserMailboxes(c.env, user.id);
    const threadId = c.req.param('id');
    const db = createDb(c.env.DB);

    const thread = await db.select().from(threads).where(eq(threads.id, threadId)).get();
    if (!thread || !mailboxIds.includes(thread.mailboxId)) {
      return c.json({ error: 'Thread not found' }, 404);
    }

    const updates: Partial<typeof messages.$inferInsert> = {};
    if (parsed.data.folder !== undefined) {
      updates.folder = parsed.data.folder;
      if (parsed.data.folder !== 'snoozed') {
        updates.snoozedUntil = null;
      }
    }
    if (parsed.data.isRead !== undefined) {
      updates.isRead = parsed.data.isRead;
    }
    if (parsed.data.isStarred !== undefined) {
      updates.isStarred = parsed.data.isStarred;
    }
    if (parsed.data.snoozedUntil !== undefined) {
      updates.snoozedUntil = parsed.data.snoozedUntil ? new Date(parsed.data.snoozedUntil) : null;
    }

    if (Object.keys(updates).length > 0) {
      await db.update(messages).set(updates).where(eq(messages.threadId, threadId));
    }

    if (parsed.data.addLabelId || parsed.data.removeLabelId) {
      const threadMsgs = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.threadId, threadId))
        .all();

      if (parsed.data.addLabelId) {
        const ownedLabel = await db
          .select()
          .from(labels)
          .where(and(eq(labels.id, parsed.data.addLabelId), eq(labels.userId, user.id)))
          .get();
        if (!ownedLabel) {
          return c.json({ error: 'Label not found' }, 404);
        }
        for (const msg of threadMsgs) {
          await db
            .insert(messageLabels)
            .values({ id: crypto.randomUUID(), messageId: msg.id, labelId: ownedLabel.id })
            .onConflictDoNothing();
        }
      }

      if (parsed.data.removeLabelId) {
        const msgIds = threadMsgs.map((item) => item.id);
        if (msgIds.length > 0) {
          await db
            .delete(messageLabels)
            .where(
              and(
                inArray(messageLabels.messageId, msgIds),
                eq(messageLabels.labelId, parsed.data.removeLabelId),
              ),
            );
        }
      }
    }

    return c.json({ ok: true });
  });

  mail.post('/mail/drafts', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = draftSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid draft payload', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const mailboxIds = await resolveUserMailboxes(c.env, user.id);
    const primaryMailboxId = mailboxIds[0];
    if (!primaryMailboxId) {
      return c.json({ error: 'No mailbox configured' }, 400);
    }

    const db = createDb(c.env.DB);
    const now = new Date();
    const subject = parsed.data.subject.trim() || '(sem assunto)';

    if (parsed.data.id) {
      const existing = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, parsed.data.id), eq(messages.mailboxId, primaryMailboxId)))
        .get();
      if (existing && existing.folder === 'drafts') {
        await db
          .update(messages)
          .set({
            toJson: JSON.stringify(parsed.data.to),
            ccJson: JSON.stringify(parsed.data.cc),
            subject,
            snippet: buildSnippet(parsed.data.bodyText),
            bodyText: parsed.data.bodyText,
            bodyHtml: `<p>${parsed.data.bodyText.replace(/\n/g, '<br/>')}</p>`,
            receivedAt: now,
          })
          .where(eq(messages.id, existing.id));
        await db
          .update(threads)
          .set({ subject, lastMessageAt: now })
          .where(eq(threads.id, existing.threadId));
        return c.json({ id: existing.id, threadId: existing.threadId });
      }
    }

    const threadId = crypto.randomUUID();
    const messageId = crypto.randomUUID();
    const rawKey = buildRawEmailR2Key(primaryMailboxId, messageId);
    const rfc822 = buildSimpleRfc822({
      fromName: user.name,
      fromAddr: user.email,
      to: parsed.data.to,
      cc: parsed.data.cc,
      subject,
      messageId: `<${messageId}@inovacode.dev>`,
      bodyText: parsed.data.bodyText,
    });
    await c.env.BUCKET.put(rawKey, rfc822, { httpMetadata: { contentType: 'message/rfc822' } });

    await db.insert(threads).values({
      id: threadId,
      mailboxId: primaryMailboxId,
      subject,
      lastMessageAt: now,
      messageCount: 1,
    });

    await db.insert(messages).values({
      id: messageId,
      threadId,
      mailboxId: primaryMailboxId,
      internetMessageId: `<${messageId}@inovacode.dev>`,
      inReplyTo: null,
      fromName: user.name,
      fromAddr: user.email,
      toJson: JSON.stringify(parsed.data.to),
      ccJson: JSON.stringify(parsed.data.cc),
      subject,
      snippet: buildSnippet(parsed.data.bodyText),
      bodyText: parsed.data.bodyText,
      bodyHtml: `<p>${parsed.data.bodyText.replace(/\n/g, '<br/>')}</p>`,
      rawR2Key: rawKey,
      folder: 'drafts',
      category: 'primary',
      isRead: true,
      isStarred: false,
      receivedAt: now,
    });

    return c.json({ id: messageId, threadId }, 201);
  });

  mail.post('/mail/send', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = sendMailSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }

    const allRecipients = Array.from(
      new Set([...parsed.data.to, ...parsed.data.cc].map((addr) => addr.toLowerCase())),
    );
    const allowedDomain = c.env.ALLOWED_EMAIL_DOMAIN.toLowerCase();
    const outsideDomainRecipients = allRecipients.filter(
      (addr) => !addr.endsWith(`@${allowedDomain}`),
    );
    if (outsideDomainRecipients.length > 0) {
      return c.json(
        {
          error:
            'Envio externo bloqueado nesta fase. Salve como rascunho ou envie para uma caixa interna @inovacode.dev.',
          code: 'outbound_disabled',
          externalRecipients: outsideDomainRecipients,
        },
        403,
      );
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const mailboxIds = await resolveUserMailboxes(c.env, user.id);
    const primaryMailboxId = mailboxIds[0];
    if (!primaryMailboxId) {
      return c.json({ error: 'No mailbox configured' }, 400);
    }

    const db = createDb(c.env.DB);
    const internalMailboxes = await db
      .select()
      .from(mailboxes)
      .where(inArray(mailboxes.address, allRecipients))
      .all();

    const internalSet = new Set(internalMailboxes.map((item) => item.address.toLowerCase()));
    const externalRecipients = allRecipients.filter((addr) => !internalSet.has(addr));

    if (externalRecipients.length > 0) {
      return c.json(
        {
          error:
            'Envio externo bloqueado nesta fase. Salve como rascunho ou envie para uma caixa interna @inovacode.dev.',
          code: 'outbound_disabled',
          externalRecipients,
        },
        403,
      );
    }

    const now = new Date();
    const internetId = `<${crypto.randomUUID()}@inovacode.dev>`;
    const bodyHtml = `<p>${parsed.data.bodyText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br/>')}</p>`;

    const senderThreadId = parsed.data.threadId ?? crypto.randomUUID();
    const senderMessageId = crypto.randomUUID();
    const senderRawKey = buildRawEmailR2Key(primaryMailboxId, senderMessageId);
    const rawRfc822 = buildSimpleRfc822({
      fromName: user.name,
      fromAddr: user.email,
      to: parsed.data.to,
      cc: parsed.data.cc,
      subject: parsed.data.subject,
      messageId: internetId,
      inReplyTo: parsed.data.inReplyTo,
      bodyText: parsed.data.bodyText,
    });

    await c.env.BUCKET.put(senderRawKey, rawRfc822, {
      httpMetadata: { contentType: 'message/rfc822' },
    });

    const existingSenderThread = await db
      .select()
      .from(threads)
      .where(and(eq(threads.id, senderThreadId), eq(threads.mailboxId, primaryMailboxId)))
      .get();

    if (existingSenderThread) {
      await db
        .update(threads)
        .set({ lastMessageAt: now, messageCount: existingSenderThread.messageCount + 1 })
        .where(eq(threads.id, senderThreadId));
    } else {
      await db.insert(threads).values({
        id: senderThreadId,
        mailboxId: primaryMailboxId,
        subject: parsed.data.subject,
        lastMessageAt: now,
        messageCount: 1,
      });
    }

    await db.insert(messages).values({
      id: senderMessageId,
      threadId: senderThreadId,
      mailboxId: primaryMailboxId,
      internetMessageId: internetId,
      inReplyTo: parsed.data.inReplyTo ?? null,
      fromName: user.name,
      fromAddr: user.email,
      toJson: JSON.stringify(parsed.data.to),
      ccJson: JSON.stringify(parsed.data.cc),
      subject: parsed.data.subject,
      snippet: buildSnippet(parsed.data.bodyText),
      bodyText: parsed.data.bodyText,
      bodyHtml,
      rawR2Key: senderRawKey,
      folder: 'sent',
      category: 'primary',
      isRead: true,
      isStarred: false,
      receivedAt: now,
    });

    for (const target of internalMailboxes) {
      const targetMsgId = crypto.randomUUID();
      const targetThreadId = crypto.randomUUID();
      const targetRawKey = buildRawEmailR2Key(target.id, targetMsgId);
      await c.env.BUCKET.put(targetRawKey, rawRfc822, {
        httpMetadata: { contentType: 'message/rfc822' },
      });
      await db.insert(threads).values({
        id: targetThreadId,
        mailboxId: target.id,
        subject: parsed.data.subject,
        lastMessageAt: now,
        messageCount: 1,
      });
      await db.insert(messages).values({
        id: targetMsgId,
        threadId: targetThreadId,
        mailboxId: target.id,
        internetMessageId: internetId,
        inReplyTo: parsed.data.inReplyTo ?? null,
        fromName: user.name,
        fromAddr: user.email,
        toJson: JSON.stringify(parsed.data.to),
        ccJson: JSON.stringify(parsed.data.cc),
        subject: parsed.data.subject,
        snippet: buildSnippet(parsed.data.bodyText),
        bodyText: parsed.data.bodyText,
        bodyHtml,
        rawR2Key: targetRawKey,
        folder: 'inbox',
        category: 'primary',
        isRead: target.id === primaryMailboxId,
        isStarred: false,
        receivedAt: now,
      });
    }

    if (parsed.data.draftId) {
      await db
        .delete(messages)
        .where(
          and(
            eq(messages.id, parsed.data.draftId),
            eq(messages.mailboxId, primaryMailboxId),
            eq(messages.folder, 'drafts'),
          ),
        );
    }

    return c.json({ ok: true, threadId: senderThreadId, messageId: senderMessageId });
  });

  mail.get('/mail/attachments/:id', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const mailboxIds = await resolveUserMailboxes(c.env, user.id);
    const attachmentId = c.req.param('id');
    const db = createDb(c.env.DB);

    const row = await db
      .select({
        id: attachments.id,
        filename: attachments.filename,
        mimeType: attachments.mimeType,
        r2Key: attachments.r2Key,
        disposition: attachments.disposition,
        mailboxId: messages.mailboxId,
      })
      .from(attachments)
      .innerJoin(messages, eq(attachments.messageId, messages.id))
      .where(eq(attachments.id, attachmentId))
      .get();

    if (!row || !mailboxIds.includes(row.mailboxId)) {
      return c.json({ error: 'Attachment not found' }, 404);
    }

    const object = await c.env.BUCKET.get(row.r2Key);
    if (!object) {
      return c.json({ error: 'Attachment file missing in R2' }, 404);
    }

    const safeName = row.filename.replace(/["\r\n]/g, '_');
    const allowInline =
      c.req.query('inline') === '1' &&
      row.mimeType.startsWith('image/') &&
      row.mimeType !== 'image/svg+xml';
    const contentDisposition = allowInline ? 'inline' : 'attachment';
    return new Response(object.body, {
      headers: {
        'Content-Type': row.mimeType,
        'Content-Disposition': `${contentDisposition}; filename="${safeName}"`,
        'X-Content-Type-Options': 'nosniff',
        ...(allowInline ? { 'Cache-Control': 'private, max-age=3600' } : {}),
      },
    });
  });

  mail.get('/labels', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const list = await db.select().from(labels).where(eq(labels.userId, user.id)).all();
    return c.json({ labels: list });
  });

  mail.post('/labels', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = createLabelSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid label payload', issues: parsed.error.issues }, 400);
    }
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const id = crypto.randomUUID();
    await db.insert(labels).values({
      id,
      userId: user.id,
      name: parsed.data.name.trim(),
      tone: parsed.data.tone,
    });
    return c.json({ label: { id, name: parsed.data.name.trim(), tone: parsed.data.tone } }, 201);
  });

  mail.delete('/labels/:id', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const labelId = c.req.param('id');
    const db = createDb(c.env.DB);
    await db.delete(labels).where(and(eq(labels.id, labelId), eq(labels.userId, user.id)));
    return c.json({ ok: true });
  });

  return mail;
}
