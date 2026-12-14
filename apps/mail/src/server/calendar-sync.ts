import { and, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import {
  CalendarUrlValidationError,
  fetchCalendarIcs,
  maskCalendarSourceUrl,
  parseIcsCalendar,
} from '@inovamail/calendar';
import type { ParsedIcsEvent } from '@inovamail/calendar';
import { calendars, createDb, eventAttendees, events } from '@inovamail/db';
import type { AppDb } from '@inovamail/db';
import type { WorkerEnv } from './types.ts';

export interface SerializedCalendar {
  id: string;
  ownerId: string;
  name: string;
  tone: 'secondary' | 'primary' | 'accent' | 'success' | 'warning';
  color: string;
  visible: boolean;
  timeZone: string;
  provider: 'local' | 'google' | 'apple' | 'samsung' | 'outlook' | 'other';
  sourceType: 'local' | 'ics_url' | 'ics_file';
  isReadOnly: boolean;
  syncEnabled: boolean;
  lastSyncedAt: string | null;
  lastSyncStatus: 'idle' | 'ok' | 'error';
  lastSyncError: string | null;
  hasSourceUrl: boolean;
  sourceUrlMasked: string | null;
  eventCount: number;
}

export interface ReconcileSummary {
  created: number;
  updated: number;
  removed: number;
  totalImported: number;
}

export interface SyncCalendarResult {
  notModified: boolean;
  summary: ReconcileSummary;
  warnings: string[];
  finalHost: string;
}

const AUTO_SYNC_INTERVAL_MS = 15 * 60_000;
const AUTO_SYNC_BATCH_LIMIT = 10;

function hashShort(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildScopedEventUid(calendarId: string, externalUid: string): string {
  const combined = `cal:${calendarId}:${externalUid}`;
  if (combined.length <= 240) {
    return combined;
  }
  return `cal:${calendarId}:${externalUid.slice(0, 140)}:${hashShort(externalUid)}`;
}

export function serializeCalendarRow(
  cal: typeof calendars.$inferSelect,
  eventCount = 0,
): SerializedCalendar {
  return {
    id: cal.id,
    ownerId: cal.ownerId,
    name: cal.name,
    tone: cal.tone,
    color: cal.color,
    visible: cal.visible,
    timeZone: cal.timeZone,
    provider: cal.provider,
    sourceType: cal.sourceType,
    isReadOnly: cal.isReadOnly,
    syncEnabled: cal.syncEnabled,
    lastSyncedAt: cal.lastSyncedAt ? cal.lastSyncedAt.toISOString() : null,
    lastSyncStatus: cal.lastSyncStatus,
    lastSyncError: cal.lastSyncError ?? null,
    hasSourceUrl: Boolean(cal.sourceUrl),
    sourceUrlMasked: maskCalendarSourceUrl(cal.sourceUrl),
    eventCount,
  };
}

export function sanitizeSyncErrorMessage(error: unknown): string {
  if (error instanceof CalendarUrlValidationError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message.replace(/https?:\/\/\S+/gi, '[URL]').slice(0, 240);
  }
  return 'Falha ao sincronizar agenda externa.';
}

export async function reconcileImportedEvents(params: {
  db: AppDb;
  calendarId: string;
  parsedEvents: ParsedIcsEvent[];
  replaceMissing: boolean;
}): Promise<ReconcileSummary> {
  const { db, calendarId, parsedEvents, replaceMissing } = params;

  const dedupedMap = new Map<string, ParsedIcsEvent>();
  for (const item of parsedEvents) {
    dedupedMap.set(item.externalUid, item);
  }
  const incomingEvents = Array.from(dedupedMap.values());

  const existingRows = await db
    .select()
    .from(events)
    .where(eq(events.calendarId, calendarId))
    .all();

  const existingByExternalUid = new Map<string, typeof events.$inferSelect>();
  for (const row of existingRows) {
    if (row.externalUid) {
      existingByExternalUid.set(row.externalUid, row);
    }
  }

  let created = 0;
  let updated = 0;
  let removed = 0;

  for (const item of incomingEvents) {
    const existing = existingByExternalUid.get(item.externalUid);
    const exdatesJson = JSON.stringify(item.exdates);

    if (existing) {
      await db
        .update(events)
        .set({
          title: item.title,
          description: item.description,
          location: item.location,
          meetingUrl: item.meetingUrl,
          startsAt: item.startsAt,
          endsAt: item.endsAt,
          isAllDay: item.isAllDay,
          reminderMinutes: item.reminderMinutes,
          rrule: item.rrule,
          exdatesJson,
          status: item.status,
        })
        .where(eq(events.id, existing.id));

      await db.delete(eventAttendees).where(eq(eventAttendees.eventId, existing.id));
      if (item.attendees.length > 0) {
        await db.insert(eventAttendees).values(
          item.attendees.map((att) => ({
            id: crypto.randomUUID(),
            eventId: existing.id,
            email: att.email,
            name: att.name,
            rsvpStatus: att.rsvpStatus,
          })),
        );
      }
      updated += 1;
    } else {
      const eventId = crypto.randomUUID();
      await db.insert(events).values({
        id: eventId,
        calendarId,
        uid: buildScopedEventUid(calendarId, item.externalUid),
        externalUid: item.externalUid,
        title: item.title,
        description: item.description,
        location: item.location,
        meetingUrl: item.meetingUrl,
        startsAt: item.startsAt,
        endsAt: item.endsAt,
        isAllDay: item.isAllDay,
        reminderMinutes: item.reminderMinutes,
        rrule: item.rrule,
        exdatesJson,
        status: item.status,
        myRsvp: 'accepted',
      });

      if (item.attendees.length > 0) {
        await db.insert(eventAttendees).values(
          item.attendees.map((att) => ({
            id: crypto.randomUUID(),
            eventId,
            email: att.email,
            name: att.name,
            rsvpStatus: att.rsvpStatus,
          })),
        );
      }
      created += 1;
    }
  }

  if (replaceMissing) {
    const staleIds: string[] = [];
    for (const row of existingRows) {
      if (row.externalUid && !dedupedMap.has(row.externalUid)) {
        staleIds.push(row.id);
      }
    }
    if (staleIds.length > 0) {
      await db.delete(events).where(inArray(events.id, staleIds));
      removed = staleIds.length;
    }
  }

  return {
    created,
    updated,
    removed,
    totalImported: incomingEvents.length,
  };
}

export async function syncSingleSubscribedCalendar(params: {
  db: AppDb;
  calendar: typeof calendars.$inferSelect;
  fetcher?: typeof fetch;
}): Promise<SyncCalendarResult> {
  const { db, calendar, fetcher } = params;
  if (calendar.sourceType !== 'ics_url' || !calendar.sourceUrl) {
    throw new Error('Apenas agendas assinadas por URL podem ser sincronizadas.');
  }

  const now = new Date();
  try {
    const fetched = await fetchCalendarIcs(calendar.sourceUrl, {
      etag: calendar.etag,
      fetcher,
    });

    if (fetched.notModified) {
      await db
        .update(calendars)
        .set({
          lastSyncedAt: now,
          lastSyncStatus: 'ok',
          lastSyncError: null,
          etag: fetched.etag,
        })
        .where(eq(calendars.id, calendar.id));

      return {
        notModified: true,
        summary: { created: 0, updated: 0, removed: 0, totalImported: 0 },
        warnings: [],
        finalHost: fetched.finalHost,
      };
    }

    const parsed = parseIcsCalendar(fetched.icsText, {
      defaultTimeZone: calendar.timeZone,
      sourceUrl: calendar.sourceUrl,
    });

    const summary = await reconcileImportedEvents({
      db,
      calendarId: calendar.id,
      parsedEvents: parsed.events,
      replaceMissing: true,
    });

    await db
      .update(calendars)
      .set({
        lastSyncedAt: now,
        lastSyncStatus: 'ok',
        lastSyncError: null,
        etag: fetched.etag,
        timeZone: parsed.timeZone ?? calendar.timeZone,
      })
      .where(eq(calendars.id, calendar.id));

    return {
      notModified: false,
      summary,
      warnings: parsed.warnings,
      finalHost: fetched.finalHost,
    };
  } catch (error: unknown) {
    const safeMessage = sanitizeSyncErrorMessage(error);
    await db
      .update(calendars)
      .set({
        lastSyncedAt: now,
        lastSyncStatus: 'error',
        lastSyncError: safeMessage,
      })
      .where(eq(calendars.id, calendar.id));
    throw error;
  }
}

export async function syncDueSubscribedCalendars(
  env: WorkerEnv,
  fetcher?: typeof fetch,
): Promise<{ processed: number; failed: number }> {
  const db = createDb(env.DB);
  const cutoff = new Date(Date.now() - AUTO_SYNC_INTERVAL_MS);

  const dueCalendars = await db
    .select()
    .from(calendars)
    .where(
      and(
        eq(calendars.sourceType, 'ics_url'),
        eq(calendars.syncEnabled, true),
        or(isNull(calendars.lastSyncedAt), lte(calendars.lastSyncedAt, cutoff)),
      ),
    )
    .limit(AUTO_SYNC_BATCH_LIMIT)
    .all();

  let processed = 0;
  let failed = 0;

  for (const cal of dueCalendars) {
    try {
      await syncSingleSubscribedCalendar({ db, calendar: cal, fetcher });
      processed += 1;
    } catch {
      failed += 1;
    }
  }

  return { processed, failed };
}
