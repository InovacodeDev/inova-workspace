import { and, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  attachments,
  createDb,
  files,
  mailboxMembers,
  messages,
  threads,
  userSettings,
  users,
} from '@inovamail/db';
import { ensureProvisionedUser, serializePublicUser } from './provisioning.ts';
import type { HonoAppContext, WorkerEnv } from './types.ts';

const DEFAULT_QUOTA_BYTES = 15 * 1024 * 1024 * 1024;

const patchSettingsSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  recoveryEmail: z.string().email().nullable().optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  density: z.enum(['comfortable', 'compact']).optional(),
  groupConversations: z.boolean().optional(),
  showPreview: z.boolean().optional(),
  markReadOnOpen: z.boolean().optional(),
  loadExternalImages: z.boolean().optional(),
  language: z.string().min(1).max(60).optional(),
  timeZone: z.string().min(1).max(80).optional(),
  dateFormat: z.enum(['DD/MM/AAAA', 'MM/DD/AAAA', 'AAAA-MM-DD']).optional(),
  firstDayOfWeek: z.enum(['monday', 'sunday']).optional(),
  signature: z.string().max(4000).optional(),
  notifyDesktop: z.boolean().optional(),
  notifySound: z.boolean().optional(),
  defaultEventMinutes: z.number().int().min(5).max(480).optional(),
  defaultReminderMinutes: z.number().int().min(0).max(10080).optional(),
});

const emptyFolderSchema = z.object({
  folder: z.enum(['trash', 'spam']),
});

export async function getUserStorageSummary(env: WorkerEnv, userId: string) {
  const db = createDb(env.DB);
  const memberships = await db
    .select({ mailboxId: mailboxMembers.mailboxId })
    .from(mailboxMembers)
    .where(eq(mailboxMembers.userId, userId))
    .all();

  const mailboxIds = memberships.map((item) => item.mailboxId);
  let mailAttachmentBytes = 0;
  let mailBodyBytes = 0;
  let mailCount = 0;
  let trashCount = 0;
  let spamCount = 0;

  if (mailboxIds.length > 0) {
    const mailStats = await db
      .select({
        folder: messages.folder,
        count: sql<number>`count(*)`,
        bodyBytes: sql<number>`coalesce(sum(length(cast(${messages.bodyText} as blob)) + length(cast(${messages.bodyHtml} as blob))), 0)`,
      })
      .from(messages)
      .where(inArray(messages.mailboxId, mailboxIds))
      .groupBy(messages.folder)
      .all();

    for (const row of mailStats) {
      const count = Number(row.count);
      mailCount += count;
      mailBodyBytes += Number(row.bodyBytes ?? 0);
      if (row.folder === 'trash') trashCount = count;
      if (row.folder === 'spam') spamCount = count;
    }

    const attSum = await db
      .select({
        total: sql<number>`coalesce(sum(${attachments.sizeBytes}), 0)`,
      })
      .from(attachments)
      .innerJoin(messages, eq(attachments.messageId, messages.id))
      .where(inArray(messages.mailboxId, mailboxIds))
      .get();

    mailAttachmentBytes = Number(attSum?.total ?? 0);
  }

  const fileSum = await db
    .select({
      total: sql<number>`coalesce(sum(${files.sizeBytes}), 0)`,
    })
    .from(files)
    .where(eq(files.ownerId, userId))
    .get();

  const fileBytes = Number(fileSum?.total ?? 0);
  const usedBytes = mailAttachmentBytes + fileBytes + mailBodyBytes;

  return {
    usedBytes,
    quotaBytes: DEFAULT_QUOTA_BYTES,
    mailAttachmentBytes,
    fileBytes,
    mailCount,
    trashCount,
    spamCount,
  };
}

export function createSettingsRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/settings', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const settings = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, user.id))
      .get();

    const storage = await getUserStorageSummary(c.env, user.id);

    return c.json({
      user: serializePublicUser(user),
      settings,
      storage,
      domain: c.env.ALLOWED_EMAIL_DOMAIN,
      teamDomain: c.env.CF_TEAM_DOMAIN,
    });
  });

  router.patch('/settings', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = patchSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid settings payload', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);

    const userUpdates: Partial<typeof users.$inferInsert> = {};
    if (parsed.data.name !== undefined) {
      userUpdates.name = parsed.data.name.trim();
    }
    if (parsed.data.recoveryEmail !== undefined) {
      userUpdates.recoveryEmail = parsed.data.recoveryEmail;
    }
    if (Object.keys(userUpdates).length > 0) {
      await db.update(users).set(userUpdates).where(eq(users.id, user.id));
    }

    const settingsUpdates: Partial<typeof userSettings.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.theme !== undefined) settingsUpdates.theme = parsed.data.theme;
    if (parsed.data.density !== undefined) settingsUpdates.density = parsed.data.density;
    if (parsed.data.groupConversations !== undefined) {
      settingsUpdates.groupConversations = parsed.data.groupConversations;
    }
    if (parsed.data.showPreview !== undefined) {
      settingsUpdates.showPreview = parsed.data.showPreview;
    }
    if (parsed.data.markReadOnOpen !== undefined) {
      settingsUpdates.markReadOnOpen = parsed.data.markReadOnOpen;
    }
    if (parsed.data.loadExternalImages !== undefined) {
      settingsUpdates.loadExternalImages = parsed.data.loadExternalImages;
    }
    if (parsed.data.language !== undefined) settingsUpdates.language = parsed.data.language;
    if (parsed.data.timeZone !== undefined) settingsUpdates.timeZone = parsed.data.timeZone;
    if (parsed.data.dateFormat !== undefined) settingsUpdates.dateFormat = parsed.data.dateFormat;
    if (parsed.data.firstDayOfWeek !== undefined) {
      settingsUpdates.firstDayOfWeek = parsed.data.firstDayOfWeek;
    }
    if (parsed.data.signature !== undefined) settingsUpdates.signature = parsed.data.signature;
    if (parsed.data.notifyDesktop !== undefined) {
      settingsUpdates.notifyDesktop = parsed.data.notifyDesktop;
    }
    if (parsed.data.notifySound !== undefined) {
      settingsUpdates.notifySound = parsed.data.notifySound;
    }
    if (parsed.data.defaultEventMinutes !== undefined) {
      settingsUpdates.defaultEventMinutes = parsed.data.defaultEventMinutes;
    }
    if (parsed.data.defaultReminderMinutes !== undefined) {
      settingsUpdates.defaultReminderMinutes = parsed.data.defaultReminderMinutes;
    }

    await db.update(userSettings).set(settingsUpdates).where(eq(userSettings.userId, user.id));

    const updatedUser = await db.select().from(users).where(eq(users.id, user.id)).get();
    const updatedSettings = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, user.id))
      .get();

    return c.json({
      user: updatedUser ? serializePublicUser(updatedUser) : serializePublicUser(user),
      settings: updatedSettings,
    });
  });

  router.get('/storage', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const storage = await getUserStorageSummary(c.env, user.id);
    return c.json({ storage });
  });

  router.post('/storage/empty', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = emptyFolderSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid folder', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const memberships = await db
      .select({ mailboxId: mailboxMembers.mailboxId })
      .from(mailboxMembers)
      .where(eq(mailboxMembers.userId, user.id))
      .all();

    const mailboxIds = memberships.map((item) => item.mailboxId);
    if (mailboxIds.length === 0) {
      return c.json({ deletedMessages: 0 });
    }

    const targets = await db
      .select({ id: messages.id, threadId: messages.threadId, rawR2Key: messages.rawR2Key })
      .from(messages)
      .where(and(inArray(messages.mailboxId, mailboxIds), eq(messages.folder, parsed.data.folder)))
      .all();

    if (targets.length === 0) {
      return c.json({ deletedMessages: 0 });
    }

    const messageIds = targets.map((item) => item.id);
    const attRows = await db
      .select({ r2Key: attachments.r2Key })
      .from(attachments)
      .where(inArray(attachments.messageId, messageIds))
      .all();

    await Promise.all(
      [...targets.map((item) => item.rawR2Key), ...attRows.map((item) => item.r2Key)].map((key) =>
        c.env.BUCKET.delete(key),
      ),
    );

    await db.delete(messages).where(inArray(messages.id, messageIds));

    const threadIds = Array.from(new Set(targets.map((item) => item.threadId)));
    for (const threadId of threadIds) {
      const remaining = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.threadId, threadId))
        .all();
      if (remaining.length === 0) {
        await db.delete(threads).where(eq(threads.id, threadId));
      } else {
        await db
          .update(threads)
          .set({ messageCount: remaining.length })
          .where(eq(threads.id, threadId));
      }
    }

    const storage = await getUserStorageSummary(c.env, user.id);
    return c.json({ deletedMessages: targets.length, storage });
  });

  return router;
}
