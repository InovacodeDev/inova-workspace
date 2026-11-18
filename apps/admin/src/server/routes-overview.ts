import { and, eq, gt, gte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  attachments,
  createDb,
  events,
  files,
  mailboxMembers,
  mailboxes,
  messages,
  oidcClients,
  passkeys,
  ssoSessions,
  users,
} from '@inovamail/db';
import type { HonoAppContext } from './types.ts';

export function createOverviewRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/overview', async (c) => {
    const db = createDb(c.env.DB);
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);

    const [
      allUsers,
      activeSessionsRow,
      passkeysCountRow,
      oidcClientsCountRow,
      mailboxCounts,
      personalOwners,
      messageBytesByMailbox,
      attachmentBytesByMailbox,
      driveBytesByUser,
      totalMessagesRow,
      messages7dRow,
      messages30dRow,
      sent7dRow,
      sent30dRow,
      totalEventsRow,
      events30dRow,
    ] = await Promise.all([
      db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          status: users.status,
        })
        .from(users)
        .all(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(ssoSessions)
        .where(gt(ssoSessions.expiresAt, now))
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(passkeys)
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(oidcClients)
        .get(),
      db
        .select({
          type: mailboxes.type,
          count: sql<number>`count(*)`,
        })
        .from(mailboxes)
        .groupBy(mailboxes.type)
        .all(),
      db
        .select({
          mailboxId: mailboxMembers.mailboxId,
          userId: mailboxMembers.userId,
        })
        .from(mailboxMembers)
        .innerJoin(mailboxes, eq(mailboxMembers.mailboxId, mailboxes.id))
        .where(and(eq(mailboxes.type, 'personal'), eq(mailboxMembers.permission, 'owner')))
        .all(),
      db
        .select({
          mailboxId: messages.mailboxId,
          total: sql<number>`coalesce(sum(length(cast(${messages.bodyText} as blob)) + length(cast(${messages.bodyHtml} as blob))), 0)`,
        })
        .from(messages)
        .groupBy(messages.mailboxId)
        .all(),
      db
        .select({
          mailboxId: messages.mailboxId,
          total: sql<number>`coalesce(sum(${attachments.sizeBytes}), 0)`,
        })
        .from(attachments)
        .innerJoin(messages, eq(attachments.messageId, messages.id))
        .groupBy(messages.mailboxId)
        .all(),
      db
        .select({
          ownerId: files.ownerId,
          total: sql<number>`coalesce(sum(${files.sizeBytes}), 0)`,
        })
        .from(files)
        .groupBy(files.ownerId)
        .all(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(messages)
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(messages)
        .where(gte(messages.receivedAt, sevenDaysAgo))
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(messages)
        .where(gte(messages.receivedAt, thirtyDaysAgo))
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(messages)
        .where(and(eq(messages.folder, 'sent'), gte(messages.receivedAt, sevenDaysAgo)))
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(messages)
        .where(and(eq(messages.folder, 'sent'), gte(messages.receivedAt, thirtyDaysAgo)))
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(events)
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(events)
        .where(gte(events.startsAt, thirtyDaysAgo))
        .get(),
    ]);

    let active = 0;
    let pending = 0;
    let disabled = 0;
    let admins = 0;
    for (const user of allUsers) {
      if (user.status === 'active') active += 1;
      if (user.status === 'pending') pending += 1;
      if (user.status === 'disabled') disabled += 1;
      if (user.role === 'admin' && user.status === 'active') admins += 1;
    }

    let personalMailboxes = 0;
    let sharedMailboxes = 0;
    for (const row of mailboxCounts) {
      if (row.type === 'personal') personalMailboxes = Number(row.count);
      if (row.type === 'shared') sharedMailboxes = Number(row.count);
    }

    const mailboxOwnerMap = new Map<string, string>(
      personalOwners.map((row) => [row.mailboxId, row.userId]),
    );
    const userMailBodyBytes = new Map<string, number>();
    const userAttachmentBytes = new Map<string, number>();
    const userDriveBytes = new Map<string, number>();

    let d1MailBodyBytes = 0;
    for (const row of messageBytesByMailbox) {
      const bytes = Number(row.total ?? 0);
      d1MailBodyBytes += bytes;
      const ownerId = mailboxOwnerMap.get(row.mailboxId);
      if (ownerId) {
        userMailBodyBytes.set(ownerId, (userMailBodyBytes.get(ownerId) ?? 0) + bytes);
      }
    }

    let r2AttachmentBytes = 0;
    for (const row of attachmentBytesByMailbox) {
      const bytes = Number(row.total ?? 0);
      r2AttachmentBytes += bytes;
      const ownerId = mailboxOwnerMap.get(row.mailboxId);
      if (ownerId) {
        userAttachmentBytes.set(ownerId, (userAttachmentBytes.get(ownerId) ?? 0) + bytes);
      }
    }

    let r2DriveBytes = 0;
    for (const row of driveBytesByUser) {
      const bytes = Number(row.total ?? 0);
      r2DriveBytes += bytes;
      userDriveBytes.set(row.ownerId, (userDriveBytes.get(row.ownerId) ?? 0) + bytes);
    }

    const byUser = allUsers
      .map((user) => {
        const mailBodyBytes = userMailBodyBytes.get(user.id) ?? 0;
        const attachmentBytes = userAttachmentBytes.get(user.id) ?? 0;
        const driveBytes = userDriveBytes.get(user.id) ?? 0;
        return {
          userId: user.id,
          email: user.email,
          name: user.name,
          mailBodyBytes,
          attachmentBytes,
          driveBytes,
          totalBytes: mailBodyBytes + attachmentBytes + driveBytes,
        };
      })
      .sort((a, b) => b.totalBytes - a.totalBytes);

    return c.json({
      accounts: {
        total: allUsers.length,
        active,
        pending,
        disabled,
        admins,
      },
      security: {
        activeSessions: Number(activeSessionsRow?.count ?? 0),
        totalPasskeys: Number(passkeysCountRow?.count ?? 0),
        oidcClients: Number(oidcClientsCountRow?.count ?? 0),
      },
      mailboxes: {
        personal: personalMailboxes,
        shared: sharedMailboxes,
      },
      storage: {
        totalBytes: d1MailBodyBytes + r2AttachmentBytes + r2DriveBytes,
        d1MailBodyBytes,
        r2AttachmentBytes,
        r2DriveBytes,
        byUser,
      },
      traffic: {
        messagesLast7Days: Number(messages7dRow?.count ?? 0),
        messagesLast30Days: Number(messages30dRow?.count ?? 0),
        sentLast7Days: Number(sent7dRow?.count ?? 0),
        sentLast30Days: Number(sent30dRow?.count ?? 0),
        totalMessages: Number(totalMessagesRow?.count ?? 0),
        totalEvents: Number(totalEventsRow?.count ?? 0),
        eventsLast30Days: Number(events30dRow?.count ?? 0),
      },
    });
  });

  return router;
}
