import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { calendars, createDb, eventAttendees, events } from '@inovamail/db';
import { ensureProvisionedUser } from './provisioning.ts';
import type { HonoAppContext } from './types.ts';

const createCalendarSchema = z.object({
  name: z.string().min(1).max(60),
  tone: z.enum(['secondary', 'primary', 'accent', 'success', 'warning']).default('secondary'),
});

const patchCalendarSchema = z.object({
  visible: z.boolean(),
});

const createEventSchema = z.object({
  calendarId: z.string().min(1),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).default(''),
  location: z.string().max(300).default(''),
  meetingUrl: z.string().max(500).default(''),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  isAllDay: z.boolean().default(false),
  reminderMinutes: z.number().int().min(0).max(10080).default(10),
  attendees: z.array(z.string().email()).max(50).default([]),
});

const patchEventSchema = z.object({
  calendarId: z.string().min(1).optional(),
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  location: z.string().max(300).optional(),
  meetingUrl: z.string().max(500).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
  isAllDay: z.boolean().optional(),
  reminderMinutes: z.number().int().min(0).max(10080).optional(),
});

const rsvpSchema = z.object({
  status: z.enum(['accepted', 'maybe', 'declined']),
});

const TONE_HEX: Record<'secondary' | 'primary' | 'accent' | 'success' | 'warning', string> = {
  secondary: '#0B5BDB',
  primary: '#5B33E6',
  accent: '#0476CB',
  success: '#0D6640',
  warning: '#8A4C00',
};

export function createCalendarRoutes() {
  const calendar = new Hono<HonoAppContext>();

  calendar.get('/calendar/calendars', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const list = await db.select().from(calendars).where(eq(calendars.ownerId, user.id)).all();
    return c.json({ calendars: list });
  });

  calendar.post('/calendar/calendars', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = createCalendarSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid calendar payload', issues: parsed.error.issues }, 400);
    }
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const id = crypto.randomUUID();
    const color = TONE_HEX[parsed.data.tone];
    await db.insert(calendars).values({
      id,
      ownerId: user.id,
      name: parsed.data.name.trim(),
      tone: parsed.data.tone,
      color,
      visible: true,
    });
    return c.json(
      { id, name: parsed.data.name.trim(), tone: parsed.data.tone, color, visible: true },
      201,
    );
  });

  calendar.patch('/calendar/calendars/:id', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = patchCalendarSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const calId = c.req.param('id');
    const db = createDb(c.env.DB);

    await db
      .update(calendars)
      .set({ visible: parsed.data.visible })
      .where(and(eq(calendars.id, calId), eq(calendars.ownerId, user.id)));

    return c.json({ ok: true });
  });

  calendar.get('/calendar/events', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);

    const userCalendars = await db
      .select()
      .from(calendars)
      .where(eq(calendars.ownerId, user.id))
      .all();

    if (userCalendars.length === 0) {
      return c.json({ calendars: [], events: [] });
    }

    const startParam = c.req.query('start');
    const endParam = c.req.query('end');
    const startDate = startParam ? new Date(startParam) : new Date(Date.now() - 1000 * 86400 * 30);
    const endDate = endParam ? new Date(endParam) : new Date(Date.now() + 1000 * 86400 * 60);

    const calMap = new Map(userCalendars.map((item) => [item.id, item]));
    const calIds = userCalendars.map((item) => item.id);

    const rows = await db
      .select()
      .from(events)
      .where(
        and(
          inArray(events.calendarId, calIds),
          gte(events.endsAt, startDate),
          lte(events.startsAt, endDate),
        ),
      )
      .all();

    const eventIds = rows.map((row) => row.id);
    const attendeeRows =
      eventIds.length > 0
        ? await db
            .select()
            .from(eventAttendees)
            .where(inArray(eventAttendees.eventId, eventIds))
            .all()
        : [];

    return c.json({
      calendars: userCalendars,
      events: rows.map((row) => {
        const cal = calMap.get(row.calendarId);
        return {
          id: row.id,
          calendarId: row.calendarId,
          calendarName: cal?.name ?? 'Calendário',
          tone: cal?.tone ?? 'secondary',
          title: row.title,
          description: row.description,
          location: row.location,
          meetingUrl: row.meetingUrl,
          startsAt: row.startsAt.toISOString(),
          endsAt: row.endsAt.toISOString(),
          isAllDay: row.isAllDay,
          reminderMinutes: row.reminderMinutes,
          status: row.status,
          myRsvp: row.myRsvp,
          attendees: attendeeRows.filter((att) => att.eventId === row.id),
        };
      }),
    });
  });

  calendar.post('/calendar/events', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = createEventSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid event payload', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);

    const ownedCal = await db
      .select()
      .from(calendars)
      .where(and(eq(calendars.id, parsed.data.calendarId), eq(calendars.ownerId, user.id)))
      .get();

    if (!ownedCal) {
      return c.json({ error: 'Calendar not found' }, 404);
    }

    const eventId = crypto.randomUUID();
    const startsAt = new Date(parsed.data.startsAt);
    const endsAt = new Date(parsed.data.endsAt);

    await db.insert(events).values({
      id: eventId,
      calendarId: ownedCal.id,
      uid: `${eventId}@inovacode.dev`,
      title: parsed.data.title,
      description: parsed.data.description,
      location: parsed.data.location,
      meetingUrl: parsed.data.meetingUrl,
      startsAt,
      endsAt,
      isAllDay: parsed.data.isAllDay,
      reminderMinutes: parsed.data.reminderMinutes,
      status: 'confirmed',
      myRsvp: 'accepted',
    });

    if (parsed.data.attendees.length > 0) {
      await db.insert(eventAttendees).values(
        parsed.data.attendees.map((email) => ({
          id: crypto.randomUUID(),
          eventId,
          email: email.toLowerCase(),
          name: email.split('@')[0] ?? email,
          rsvpStatus: 'pending' as const,
        })),
      );
    }

    return c.json({ id: eventId }, 201);
  });

  calendar.patch('/calendar/events/:id', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = patchEventSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid event payload', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const eventId = c.req.param('id');
    const db = createDb(c.env.DB);

    const existing = await db
      .select({ id: events.id, ownerId: calendars.ownerId })
      .from(events)
      .innerJoin(calendars, eq(events.calendarId, calendars.id))
      .where(eq(events.id, eventId))
      .get();

    if (!existing || existing.ownerId !== user.id) {
      return c.json({ error: 'Event not found' }, 404);
    }

    const updates: Partial<typeof events.$inferInsert> = {};
    if (parsed.data.calendarId !== undefined) updates.calendarId = parsed.data.calendarId;
    if (parsed.data.title !== undefined) updates.title = parsed.data.title;
    if (parsed.data.description !== undefined) updates.description = parsed.data.description;
    if (parsed.data.location !== undefined) updates.location = parsed.data.location;
    if (parsed.data.meetingUrl !== undefined) updates.meetingUrl = parsed.data.meetingUrl;
    if (parsed.data.startsAt !== undefined) updates.startsAt = new Date(parsed.data.startsAt);
    if (parsed.data.endsAt !== undefined) updates.endsAt = new Date(parsed.data.endsAt);
    if (parsed.data.isAllDay !== undefined) updates.isAllDay = parsed.data.isAllDay;
    if (parsed.data.reminderMinutes !== undefined) {
      updates.reminderMinutes = parsed.data.reminderMinutes;
    }

    if (Object.keys(updates).length > 0) {
      await db.update(events).set(updates).where(eq(events.id, eventId));
    }

    return c.json({ ok: true });
  });

  calendar.delete('/calendar/events/:id', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const eventId = c.req.param('id');
    const db = createDb(c.env.DB);

    const existing = await db
      .select({ id: events.id, ownerId: calendars.ownerId })
      .from(events)
      .innerJoin(calendars, eq(events.calendarId, calendars.id))
      .where(eq(events.id, eventId))
      .get();

    if (!existing || existing.ownerId !== user.id) {
      return c.json({ error: 'Event not found' }, 404);
    }

    await db.delete(events).where(eq(events.id, eventId));
    return c.json({ ok: true });
  });

  calendar.post('/calendar/events/:id/rsvp', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = rsvpSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid RSVP payload', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const eventId = c.req.param('id');
    const db = createDb(c.env.DB);

    const existing = await db
      .select({ id: events.id, ownerId: calendars.ownerId })
      .from(events)
      .innerJoin(calendars, eq(events.calendarId, calendars.id))
      .where(eq(events.id, eventId))
      .get();

    if (!existing || existing.ownerId !== user.id) {
      return c.json({ error: 'Event not found' }, 404);
    }

    await db.update(events).set({ myRsvp: parsed.data.status }).where(eq(events.id, eventId));

    await db
      .update(eventAttendees)
      .set({ rsvpStatus: parsed.data.status })
      .where(and(eq(eventAttendees.eventId, eventId), eq(eventAttendees.email, user.email)));

    return c.json({ ok: true, status: parsed.data.status });
  });

  return calendar;
}
