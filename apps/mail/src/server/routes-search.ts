import { and, desc, eq, inArray, like, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { calendars, createDb, events, mailboxMembers, messages } from '@inovamail/db';
import { ensureProvisionedUser } from './provisioning.ts';
import type { HonoAppContext } from './types.ts';

export function createSearchRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/search', async (c) => {
    const query = (c.req.query('q') ?? '').trim();
    if (!query) {
      return c.json({ emails: [], contacts: [], events: [] });
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const pattern = `%${query}%`;

    const memberships = await db
      .select({ mailboxId: mailboxMembers.mailboxId })
      .from(mailboxMembers)
      .where(eq(mailboxMembers.userId, user.id))
      .all();
    const mailboxIds = memberships.map((item) => item.mailboxId);

    const matchedEmails =
      mailboxIds.length > 0
        ? await db
            .select({
              id: messages.id,
              threadId: messages.threadId,
              subject: messages.subject,
              snippet: messages.snippet,
              fromName: messages.fromName,
              fromAddr: messages.fromAddr,
              folder: messages.folder,
              receivedAt: messages.receivedAt,
            })
            .from(messages)
            .where(
              and(
                inArray(messages.mailboxId, mailboxIds),
                or(
                  like(messages.subject, pattern),
                  like(messages.snippet, pattern),
                  like(messages.fromName, pattern),
                  like(messages.fromAddr, pattern),
                ),
              ),
            )
            .orderBy(desc(messages.receivedAt))
            .limit(8)
            .all()
        : [];

    const matchedSenders =
      mailboxIds.length > 0
        ? await db
            .select({
              fromName: messages.fromName,
              fromAddr: messages.fromAddr,
            })
            .from(messages)
            .where(
              and(
                inArray(messages.mailboxId, mailboxIds),
                or(like(messages.fromName, pattern), like(messages.fromAddr, pattern)),
              ),
            )
            .limit(20)
            .all()
        : [];

    const contactMap = new Map<string, { name: string; email: string }>();
    for (const row of matchedSenders) {
      const addr = row.fromAddr.toLowerCase();
      if (!contactMap.has(addr)) {
        contactMap.set(addr, { name: row.fromName || row.fromAddr, email: row.fromAddr });
      }
    }

    const userCalendars = await db
      .select({ id: calendars.id, name: calendars.name, color: calendars.color })
      .from(calendars)
      .where(eq(calendars.ownerId, user.id))
      .all();
    const calMap = new Map(userCalendars.map((item) => [item.id, item]));
    const calIds = userCalendars.map((item) => item.id);

    const matchedEvents =
      calIds.length > 0
        ? await db
            .select({
              id: events.id,
              calendarId: events.calendarId,
              title: events.title,
              location: events.location,
              startsAt: events.startsAt,
              endsAt: events.endsAt,
            })
            .from(events)
            .where(
              and(
                inArray(events.calendarId, calIds),
                or(like(events.title, pattern), like(events.description, pattern)),
              ),
            )
            .orderBy(desc(events.startsAt))
            .limit(6)
            .all()
        : [];

    return c.json({
      emails: matchedEmails.map((item) => ({
        id: item.id,
        threadId: item.threadId,
        subject: item.subject,
        snippet: item.snippet,
        fromName: item.fromName || item.fromAddr,
        fromAddr: item.fromAddr,
        folder: item.folder,
        receivedAt: item.receivedAt.toISOString(),
      })),
      contacts: Array.from(contactMap.values()).slice(0, 6),
      events: matchedEvents.map((item) => {
        const cal = calMap.get(item.calendarId);
        return {
          id: item.id,
          calendarId: item.calendarId,
          calendarName: cal?.name ?? 'Agenda',
          calendarColor: cal?.color ?? '#0B5BDB',
          title: item.title,
          location: item.location,
          startsAt: item.startsAt.toISOString(),
          endsAt: item.endsAt.toISOString(),
        };
      }),
    });
  });

  return router;
}
