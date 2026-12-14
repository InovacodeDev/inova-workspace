import { and, eq, gte, inArray, isNotNull, lte, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  CalendarUrlValidationError,
  expandEventOccurrences,
  fetchCalendarIcs,
  maskCalendarSourceUrl,
  MAX_ICS_BYTES,
  normalizeAndValidateCalendarUrl,
  parseIcsCalendar,
} from '@inovamail/calendar';
import { calendars, createDb, eventAttendees, events, recordAuditLog } from '@inovamail/db';
import {
  reconcileImportedEvents,
  sanitizeSyncErrorMessage,
  serializeCalendarRow,
  syncSingleSubscribedCalendar,
} from './calendar-sync.ts';
import { ensureProvisionedUser, getRequestAuditContext } from './provisioning.ts';
import type { HonoAppContext } from './types.ts';

const calendarToneSchema = z.enum(['secondary', 'primary', 'accent', 'success', 'warning']);
const externalProviderSchema = z.enum(['google', 'apple', 'samsung', 'outlook', 'other']);

const createCalendarSchema = z.object({
  name: z.string().min(1).max(60),
  tone: calendarToneSchema.default('secondary'),
});

const patchCalendarSchema = z
  .object({
    visible: z.boolean().optional(),
    name: z.string().trim().min(1).max(60).optional(),
    tone: calendarToneSchema.optional(),
    syncEnabled: z.boolean().optional(),
    provider: externalProviderSchema.optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'At least one field must be provided',
  });

const previewImportSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('url'),
    url: z.string().trim().min(1).max(2048),
  }),
  z.object({
    mode: z.literal('ics'),
    icsContent: z.string().min(1),
    fileName: z.string().max(120).optional(),
  }),
]);

const importCalendarSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('url'),
    url: z.string().trim().min(1).max(2048),
    name: z.string().trim().min(1).max(60).optional(),
    tone: calendarToneSchema.default('accent'),
    provider: externalProviderSchema.optional(),
    syncEnabled: z.boolean().default(true),
  }),
  z.object({
    mode: z.literal('ics'),
    icsContent: z.string().min(1),
    targetCalendarId: z.string().min(1).optional(),
    name: z.string().trim().min(1).max(60).optional(),
    tone: calendarToneSchema.default('primary'),
    provider: externalProviderSchema.optional(),
    fileName: z.string().max(120).optional(),
  }),
]);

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

const PROVIDER_FALLBACK_NAME: Record<'google' | 'apple' | 'samsung' | 'outlook' | 'other', string> =
  {
    google: 'Google Calendar',
    apple: 'Apple iCloud',
    samsung: 'Samsung Calendar',
    outlook: 'Outlook Calendar',
    other: 'Agenda importada',
  };

function parseExdatesJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function deriveNameFromFileName(fileName: string | undefined): string | null {
  if (!fileName) return null;
  const cleaned = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 60) : null;
}

function mapUrlErrorStatus(error: CalendarUrlValidationError): 400 | 413 | 502 {
  if (error.code === 'payload_too_large') return 413;
  if (error.code === 'fetch_failed' || error.code === 'too_many_redirects') return 502;
  return 400;
}

export function createCalendarRoutes(options?: { fetcher?: typeof fetch }) {
  const calendar = new Hono<HonoAppContext>();
  const fetcher = options?.fetcher;

  calendar.get('/calendar/calendars', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const list = await db.select().from(calendars).where(eq(calendars.ownerId, user.id)).all();
    const calIds = list.map((item) => item.id);
    const countRows =
      calIds.length > 0
        ? await db
            .select({ calendarId: events.calendarId })
            .from(events)
            .where(inArray(events.calendarId, calIds))
            .all()
        : [];
    const countMap = new Map<string, number>();
    for (const row of countRows) {
      countMap.set(row.calendarId, (countMap.get(row.calendarId) ?? 0) + 1);
    }

    return c.json({
      calendars: list.map((item) => serializeCalendarRow(item, countMap.get(item.id) ?? 0)),
    });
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
      provider: 'local',
      sourceType: 'local',
      isReadOnly: false,
      syncEnabled: false,
      lastSyncStatus: 'idle',
    });
    const created = await db.select().from(calendars).where(eq(calendars.id, id)).get();
    return c.json(
      created
        ? serializeCalendarRow(created, 0)
        : { id, name: parsed.data.name.trim(), tone: parsed.data.tone, color, visible: true },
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

    const existing = await db
      .select()
      .from(calendars)
      .where(and(eq(calendars.id, calId), eq(calendars.ownerId, user.id)))
      .get();

    if (!existing) {
      return c.json({ error: 'Calendar not found' }, 404);
    }

    const updates: Partial<typeof calendars.$inferInsert> = {};
    if (parsed.data.visible !== undefined) updates.visible = parsed.data.visible;
    if (parsed.data.name !== undefined) updates.name = parsed.data.name.trim();
    if (parsed.data.tone !== undefined) {
      updates.tone = parsed.data.tone;
      updates.color = TONE_HEX[parsed.data.tone];
    }
    if (parsed.data.syncEnabled !== undefined && existing.sourceType === 'ics_url') {
      updates.syncEnabled = parsed.data.syncEnabled;
    }
    if (parsed.data.provider !== undefined && existing.sourceType !== 'local') {
      updates.provider = parsed.data.provider;
    }

    if (Object.keys(updates).length > 0) {
      await db
        .update(calendars)
        .set(updates)
        .where(and(eq(calendars.id, calId), eq(calendars.ownerId, user.id)));
    }

    const updated = await db.select().from(calendars).where(eq(calendars.id, calId)).get();
    return c.json({ ok: true, calendar: updated ? serializeCalendarRow(updated) : null });
  });

  calendar.delete('/calendar/calendars/:id', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const calId = c.req.param('id');
    const db = createDb(c.env.DB);

    const userCalendars = await db
      .select()
      .from(calendars)
      .where(eq(calendars.ownerId, user.id))
      .all();

    const target = userCalendars.find((item) => item.id === calId);
    if (!target) {
      return c.json({ error: 'Calendar not found' }, 404);
    }

    if (target.sourceType === 'local') {
      const localCount = userCalendars.filter((item) => item.sourceType === 'local').length;
      if (localCount <= 1) {
        return c.json(
          {
            error: 'Não é possível excluir sua única agenda local.',
            code: 'last_local_calendar',
          },
          400,
        );
      }
    }

    await db.delete(calendars).where(and(eq(calendars.id, calId), eq(calendars.ownerId, user.id)));

    await recordAuditLog(db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'calendar.delete',
      targetType: 'calendar',
      targetId: target.id,
      status: 'success',
      metadata: {
        provider: target.provider,
        sourceType: target.sourceType,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  calendar.post('/calendar/import/preview', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = previewImportSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid import preview payload', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    await ensureProvisionedUser(c.env, identity);

    try {
      let icsText: string;
      let sourceUrlForDetection: string | null = null;
      let sourceUrlMasked: string | null = null;
      let fileNameHint: string | undefined;

      if (parsed.data.mode === 'url') {
        const fetched = await fetchCalendarIcs(parsed.data.url, { fetcher });
        icsText = fetched.icsText;
        sourceUrlForDetection = fetched.finalUrl;
        sourceUrlMasked = maskCalendarSourceUrl(fetched.finalUrl);
      } else {
        const byteSize = new TextEncoder().encode(parsed.data.icsContent).byteLength;
        if (byteSize > MAX_ICS_BYTES) {
          return c.json(
            {
              error: 'O arquivo .ics excede o limite máximo de 5 MB.',
              code: 'payload_too_large',
            },
            413,
          );
        }
        icsText = parsed.data.icsContent;
        fileNameHint = parsed.data.fileName;
      }

      const parsedCal = parseIcsCalendar(icsText, { sourceUrl: sourceUrlForDetection });
      const suggestedName =
        parsedCal.calendarName ??
        deriveNameFromFileName(fileNameHint) ??
        PROVIDER_FALLBACK_NAME[parsedCal.detectedProvider];

      const nowMs = Date.now();
      const sortedSample = [...parsedCal.events]
        .sort((a, b) => {
          const aUpcoming = a.endsAt.getTime() >= nowMs ? 0 : 1;
          const bUpcoming = b.endsAt.getTime() >= nowMs ? 0 : 1;
          if (aUpcoming !== bUpcoming) return aUpcoming - bUpcoming;
          return a.startsAt.getTime() - b.startsAt.getTime();
        })
        .slice(0, 5)
        .map((ev) => ({
          title: ev.title,
          startsAt: ev.startsAt.toISOString(),
          endsAt: ev.endsAt.toISOString(),
          isAllDay: ev.isAllDay,
          isRecurring: Boolean(ev.rrule),
        }));

      return c.json({
        suggestedName,
        detectedProvider: parsedCal.detectedProvider,
        timeZone: parsedCal.timeZone ?? 'America/Sao_Paulo',
        eventCount: parsedCal.events.length,
        recurringCount: parsedCal.events.filter((ev) => Boolean(ev.rrule)).length,
        warnings: parsedCal.warnings,
        sourceUrlMasked,
        sampleEvents: sortedSample,
      });
    } catch (error: unknown) {
      if (error instanceof CalendarUrlValidationError) {
        return c.json({ error: error.message, code: error.code }, mapUrlErrorStatus(error));
      }
      return c.json({ error: sanitizeSyncErrorMessage(error), code: 'invalid_ics' }, 400);
    }
  });

  calendar.post('/calendar/import', async (c) => {
    const body: unknown = await c.req.json();
    const parsed = importCalendarSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid calendar import payload', issues: parsed.error.issues }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const auditCtx = getRequestAuditContext(c.req.raw.headers);

    try {
      if (parsed.data.mode === 'url') {
        const normalizedUrl = normalizeAndValidateCalendarUrl(parsed.data.url).toString();
        const duplicate = await db
          .select({ id: calendars.id })
          .from(calendars)
          .where(
            and(
              eq(calendars.ownerId, user.id),
              eq(calendars.sourceType, 'ics_url'),
              eq(calendars.sourceUrl, normalizedUrl),
            ),
          )
          .get();

        if (duplicate) {
          return c.json(
            {
              error: 'Esta agenda já está assinada. Use sincronizar para atualizar.',
              code: 'calendar_already_subscribed',
              calendarId: duplicate.id,
            },
            409,
          );
        }

        const fetched = await fetchCalendarIcs(normalizedUrl, { fetcher });
        const parsedCal = parseIcsCalendar(fetched.icsText, { sourceUrl: fetched.finalUrl });
        const provider = parsed.data.provider ?? parsedCal.detectedProvider;
        const calendarName = (
          parsed.data.name ??
          parsedCal.calendarName ??
          PROVIDER_FALLBACK_NAME[provider]
        ).slice(0, 60);
        const calendarId = crypto.randomUUID();
        const now = new Date();

        await db.insert(calendars).values({
          id: calendarId,
          ownerId: user.id,
          name: calendarName,
          tone: parsed.data.tone,
          color: TONE_HEX[parsed.data.tone],
          visible: true,
          timeZone: parsedCal.timeZone ?? 'America/Sao_Paulo',
          provider,
          sourceType: 'ics_url',
          sourceUrl: normalizedUrl,
          isReadOnly: true,
          syncEnabled: parsed.data.syncEnabled,
          lastSyncedAt: now,
          lastSyncStatus: 'ok',
          lastSyncError: null,
          etag: fetched.etag,
        });

        const summary = await reconcileImportedEvents({
          db,
          calendarId,
          parsedEvents: parsedCal.events,
          replaceMissing: true,
        });

        await recordAuditLog(db, {
          actorUserId: user.id,
          actorEmail: user.email,
          action: 'calendar.import',
          targetType: 'calendar',
          targetId: calendarId,
          status: 'success',
          metadata: {
            provider,
            sourceType: 'ics_url',
            host: fetched.finalHost,
            created: summary.created,
            updated: summary.updated,
          },
          ...auditCtx,
        });

        const createdCal = await db
          .select()
          .from(calendars)
          .where(eq(calendars.id, calendarId))
          .get();
        return c.json(
          {
            calendar: createdCal ? serializeCalendarRow(createdCal, summary.totalImported) : null,
            summary,
            warnings: parsedCal.warnings,
          },
          201,
        );
      }

      const byteSize = new TextEncoder().encode(parsed.data.icsContent).byteLength;
      if (byteSize > MAX_ICS_BYTES) {
        return c.json(
          {
            error: 'O arquivo .ics excede o limite máximo de 5 MB.',
            code: 'payload_too_large',
          },
          413,
        );
      }

      const parsedCal = parseIcsCalendar(parsed.data.icsContent);
      const provider = parsed.data.provider ?? parsedCal.detectedProvider;
      const now = new Date();

      let targetCalendarId: string;
      if (parsed.data.targetCalendarId) {
        const existingTarget = await db
          .select()
          .from(calendars)
          .where(
            and(eq(calendars.id, parsed.data.targetCalendarId), eq(calendars.ownerId, user.id)),
          )
          .get();

        if (!existingTarget) {
          return c.json({ error: 'Calendar not found' }, 404);
        }
        if (existingTarget.isReadOnly) {
          return c.json(
            {
              error: 'Agenda sincronizada é somente leitura.',
              code: 'calendar_read_only',
            },
            403,
          );
        }
        targetCalendarId = existingTarget.id;
      } else {
        targetCalendarId = crypto.randomUUID();
        const calendarName = (
          parsed.data.name ??
          parsedCal.calendarName ??
          deriveNameFromFileName(parsed.data.fileName) ??
          PROVIDER_FALLBACK_NAME[provider]
        ).slice(0, 60);

        await db.insert(calendars).values({
          id: targetCalendarId,
          ownerId: user.id,
          name: calendarName,
          tone: parsed.data.tone,
          color: TONE_HEX[parsed.data.tone],
          visible: true,
          timeZone: parsedCal.timeZone ?? 'America/Sao_Paulo',
          provider,
          sourceType: 'ics_file',
          sourceUrl: null,
          isReadOnly: false,
          syncEnabled: false,
          lastSyncedAt: now,
          lastSyncStatus: 'ok',
          lastSyncError: null,
          etag: null,
        });
      }

      const summary = await reconcileImportedEvents({
        db,
        calendarId: targetCalendarId,
        parsedEvents: parsedCal.events,
        replaceMissing: false,
      });

      await recordAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'calendar.import',
        targetType: 'calendar',
        targetId: targetCalendarId,
        status: 'success',
        metadata: {
          provider,
          sourceType: 'ics_file',
          created: summary.created,
          updated: summary.updated,
        },
        ...auditCtx,
      });

      const targetCal = await db
        .select()
        .from(calendars)
        .where(eq(calendars.id, targetCalendarId))
        .get();
      const totalRows = await db
        .select({ id: events.id })
        .from(events)
        .where(eq(events.calendarId, targetCalendarId))
        .all();

      return c.json(
        {
          calendar: targetCal ? serializeCalendarRow(targetCal, totalRows.length) : null,
          summary,
          warnings: parsedCal.warnings,
        },
        201,
      );
    } catch (error: unknown) {
      if (error instanceof CalendarUrlValidationError) {
        return c.json({ error: error.message, code: error.code }, mapUrlErrorStatus(error));
      }
      return c.json({ error: sanitizeSyncErrorMessage(error), code: 'invalid_ics' }, 400);
    }
  });

  calendar.post('/calendar/calendars/:id/sync', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const calId = c.req.param('id');
    const db = createDb(c.env.DB);
    const auditCtx = getRequestAuditContext(c.req.raw.headers);

    const existing = await db
      .select()
      .from(calendars)
      .where(and(eq(calendars.id, calId), eq(calendars.ownerId, user.id)))
      .get();

    if (!existing) {
      return c.json({ error: 'Calendar not found' }, 404);
    }
    if (existing.sourceType !== 'ics_url' || !existing.sourceUrl) {
      return c.json({ error: 'Apenas agendas assinadas por URL podem ser sincronizadas.' }, 400);
    }

    try {
      const result = await syncSingleSubscribedCalendar({
        db,
        calendar: existing,
        fetcher,
      });

      await recordAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'calendar.sync',
        targetType: 'calendar',
        targetId: existing.id,
        status: 'success',
        metadata: {
          provider: existing.provider,
          host: result.finalHost,
          notModified: result.notModified,
          created: result.summary.created,
          updated: result.summary.updated,
          removed: result.summary.removed,
        },
        ...auditCtx,
      });

      const refreshed = await db
        .select()
        .from(calendars)
        .where(eq(calendars.id, existing.id))
        .get();
      const totalRows = await db
        .select({ id: events.id })
        .from(events)
        .where(eq(events.calendarId, existing.id))
        .all();

      return c.json({
        ok: true,
        notModified: result.notModified,
        summary: result.summary,
        warnings: result.warnings,
        calendar: refreshed ? serializeCalendarRow(refreshed, totalRows.length) : null,
      });
    } catch (error: unknown) {
      await recordAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'calendar.sync',
        targetType: 'calendar',
        targetId: existing.id,
        status: 'failure',
        metadata: {
          provider: existing.provider,
          reason: sanitizeSyncErrorMessage(error),
        },
        ...auditCtx,
      });
      if (error instanceof CalendarUrlValidationError) {
        return c.json({ error: error.message, code: error.code }, mapUrlErrorStatus(error));
      }
      return c.json({ error: sanitizeSyncErrorMessage(error), code: 'sync_failed' }, 502);
    }
  });

  calendar.post('/calendar/sync-all', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);

    const subscribed = await db
      .select()
      .from(calendars)
      .where(
        and(
          eq(calendars.ownerId, user.id),
          eq(calendars.sourceType, 'ics_url'),
          eq(calendars.syncEnabled, true),
        ),
      )
      .all();

    let syncedCount = 0;
    let failedCount = 0;
    const results: Array<{
      calendarId: string;
      name: string;
      ok: boolean;
      notModified?: boolean;
      error?: string;
    }> = [];

    for (const cal of subscribed) {
      try {
        const res = await syncSingleSubscribedCalendar({ db, calendar: cal, fetcher });
        syncedCount += 1;
        results.push({
          calendarId: cal.id,
          name: cal.name,
          ok: true,
          notModified: res.notModified,
        });
      } catch (error: unknown) {
        failedCount += 1;
        results.push({
          calendarId: cal.id,
          name: cal.name,
          ok: false,
          error: sanitizeSyncErrorMessage(error),
        });
      }
    }

    return c.json({ syncedCount, failedCount, results });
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
          lte(events.startsAt, endDate),
          or(gte(events.endsAt, startDate), isNotNull(events.rrule)),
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

    const attendeesByEvent = new Map<string, typeof attendeeRows>();
    for (const att of attendeeRows) {
      const list = attendeesByEvent.get(att.eventId) ?? [];
      list.push(att);
      attendeesByEvent.set(att.eventId, list);
    }

    const expandedEvents: Array<{
      id: string;
      baseEventId: string;
      calendarId: string;
      calendarName: string;
      tone: 'secondary' | 'primary' | 'accent' | 'success' | 'warning';
      provider: 'local' | 'google' | 'apple' | 'samsung' | 'outlook' | 'other';
      isReadOnly: boolean;
      uid: string;
      title: string;
      description: string;
      location: string;
      meetingUrl: string;
      startsAt: string;
      endsAt: string;
      isAllDay: boolean;
      isRecurring: boolean;
      rrule: string | null;
      reminderMinutes: number;
      status: 'confirmed' | 'cancelled';
      myRsvp: 'accepted' | 'maybe' | 'declined' | 'pending';
      attendees: typeof attendeeRows;
    }> = [];

    for (const row of rows) {
      const cal = calMap.get(row.calendarId);
      const exdates = parseExdatesJson(row.exdatesJson);
      const occurrences = expandEventOccurrences(
        {
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          rrule: row.rrule,
          exdates,
        },
        startDate,
        endDate,
      );

      const isRecurring = Boolean(row.rrule);
      const rowAttendees = attendeesByEvent.get(row.id) ?? [];

      for (const occ of occurrences) {
        expandedEvents.push({
          id: isRecurring ? `${row.id}::${occ.occurrenceKey}` : row.id,
          baseEventId: row.id,
          calendarId: row.calendarId,
          calendarName: cal?.name ?? 'Calendário',
          tone: cal?.tone ?? 'secondary',
          provider: cal?.provider ?? 'local',
          isReadOnly: cal?.isReadOnly ?? false,
          uid: row.uid,
          title: row.title,
          description: row.description,
          location: row.location,
          meetingUrl: row.meetingUrl,
          startsAt: occ.startsAt.toISOString(),
          endsAt: occ.endsAt.toISOString(),
          isAllDay: row.isAllDay,
          isRecurring,
          rrule: row.rrule,
          reminderMinutes: row.reminderMinutes,
          status: row.status,
          myRsvp: row.myRsvp,
          attendees: rowAttendees,
        });
      }
    }

    expandedEvents.sort((a, b) => a.startsAt.localeCompare(b.startsAt));

    return c.json({
      calendars: userCalendars.map((item) => serializeCalendarRow(item)),
      events: expandedEvents,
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
    if (ownedCal.isReadOnly) {
      return c.json(
        { error: 'Agenda sincronizada é somente leitura.', code: 'calendar_read_only' },
        403,
      );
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
      .select({
        id: events.id,
        ownerId: calendars.ownerId,
        isReadOnly: calendars.isReadOnly,
      })
      .from(events)
      .innerJoin(calendars, eq(events.calendarId, calendars.id))
      .where(eq(events.id, eventId))
      .get();

    if (!existing || existing.ownerId !== user.id) {
      return c.json({ error: 'Event not found' }, 404);
    }
    if (existing.isReadOnly) {
      return c.json(
        { error: 'Agenda sincronizada é somente leitura.', code: 'calendar_read_only' },
        403,
      );
    }

    if (parsed.data.calendarId !== undefined) {
      const targetCal = await db
        .select({ id: calendars.id, isReadOnly: calendars.isReadOnly })
        .from(calendars)
        .where(and(eq(calendars.id, parsed.data.calendarId), eq(calendars.ownerId, user.id)))
        .get();
      if (!targetCal) {
        return c.json({ error: 'Calendar not found' }, 404);
      }
      if (targetCal.isReadOnly) {
        return c.json(
          { error: 'Agenda sincronizada é somente leitura.', code: 'calendar_read_only' },
          403,
        );
      }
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
      .select({
        id: events.id,
        ownerId: calendars.ownerId,
        isReadOnly: calendars.isReadOnly,
      })
      .from(events)
      .innerJoin(calendars, eq(events.calendarId, calendars.id))
      .where(eq(events.id, eventId))
      .get();

    if (!existing || existing.ownerId !== user.id) {
      return c.json({ error: 'Event not found' }, 404);
    }
    if (existing.isReadOnly) {
      return c.json(
        { error: 'Agenda sincronizada é somente leitura.', code: 'calendar_read_only' },
        403,
      );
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
