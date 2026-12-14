import { detectCalendarProvider } from './url.ts';
import type { ExternalCalendarProvider } from './url.ts';

export const MAX_IMPORT_EVENTS = 2000;

export interface ParsedIcsAttendee {
  email: string;
  name: string;
  rsvpStatus: 'pending' | 'accepted' | 'declined' | 'maybe';
}

export interface ParsedIcsEvent {
  externalUid: string;
  title: string;
  description: string;
  location: string;
  meetingUrl: string;
  startsAt: Date;
  endsAt: Date;
  isAllDay: boolean;
  reminderMinutes: number;
  rrule: string | null;
  exdates: string[];
  status: 'confirmed' | 'cancelled';
  attendees: ParsedIcsAttendee[];
}

export interface ParsedIcsCalendar {
  calendarName: string | null;
  timeZone: string | null;
  prodId: string | null;
  detectedProvider: ExternalCalendarProvider;
  events: ParsedIcsEvent[];
  warnings: string[];
}

interface ContentLine {
  name: string;
  params: Record<string, string>;
  value: string;
}

const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  'e. south america standard time': 'America/Sao_Paulo',
  'sa eastern standard time': 'America/Sao_Paulo',
  'bahia standard time': 'America/Bahia',
  'central brazilian standard time': 'America/Cuiaba',
  'sa western standard time': 'America/Manaus',
  'argentina standard time': 'America/Argentina/Buenos_Aires',
  utc: 'UTC',
  'gmt standard time': 'Europe/London',
  'greenwich standard time': 'UTC',
  'w. europe standard time': 'Europe/Berlin',
  'romance standard time': 'Europe/Paris',
  'central europe standard time': 'Europe/Budapest',
  'eastern standard time': 'America/New_York',
  'us eastern standard time': 'America/New_York',
  'central standard time': 'America/Chicago',
  'mountain standard time': 'America/Denver',
  'pacific standard time': 'America/Los_Angeles',
  'tokyo standard time': 'Asia/Tokyo',
  'aus eastern standard time': 'Australia/Sydney',
};

// REGEX: extracts https meeting links from conference, location, or description fields
const MEETING_URL_PATTERN =
  /https:\/\/(?:meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.jit\.si|whereby\.com|meet\.inovacode\.dev)\/[^\s<>")]+/i;

// REGEX: parses ISO 8601 / RFC 5545 duration values such as -PT15M, PT1H30M, P1D
const ICS_DURATION_PATTERN =
  /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i;

function unfoldIcsLines(rawText: string): string[] {
  const normalized = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const unfolded: string[] = [];

  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] = `${unfolded[unfolded.length - 1] ?? ''}${line.slice(1)}`;
    } else if (line.length > 0) {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function parseContentLine(line: string): ContentLine | null {
  let inQuotes = false;
  let colonIndex = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ':' && !inQuotes) {
      colonIndex = i;
      break;
    }
  }
  if (colonIndex <= 0) {
    return null;
  }

  const header = line.slice(0, colonIndex);
  const value = line.slice(colonIndex + 1);
  const segments: string[] = [];
  let current = '';
  inQuotes = false;

  for (let i = 0; i < header.length; i += 1) {
    const ch = header[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ';' && !inQuotes) {
      segments.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  segments.push(current);

  const name = (segments[0] ?? '').trim().toUpperCase();
  if (!name) {
    return null;
  }

  const params: Record<string, string> = {};
  for (let i = 1; i < segments.length; i += 1) {
    const segment = segments[i] ?? '';
    const eqIndex = segment.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = segment.slice(0, eqIndex).trim().toUpperCase();
    let paramVal = segment.slice(eqIndex + 1).trim();
    if (paramVal.startsWith('"') && paramVal.endsWith('"') && paramVal.length >= 2) {
      paramVal = paramVal.slice(1, -1);
    }
    params[key] = paramVal;
  }

  return { name, params, value };
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function resolveTimeZone(rawTz: string | undefined, fallbackTz: string): string {
  if (!rawTz) {
    return fallbackTz;
  }
  const cleaned = rawTz.replace(/^\/+/, '').trim();
  const mapped = WINDOWS_TO_IANA_TZ[cleaned.toLowerCase()];
  const candidate = mapped ?? cleaned;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return fallbackTz;
  }
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const lookup = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');

  const asUtc = Date.UTC(
    lookup('year'),
    lookup('month') - 1,
    lookup('day'),
    lookup('hour') === 24 ? 0 : lookup('hour'),
    lookup('minute'),
    lookup('second'),
  );
  return asUtc - date.getTime();
}

// ALGORITHM: two-pass wall-clock to UTC conversion for IANA time zones including DST transitions
function zonedWallClockToUtc(
  parts: { year: number; month: number; day: number; hour: number; minute: number; second: number },
  timeZone: string,
): Date {
  const guessUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const firstOffset = getTimeZoneOffsetMs(new Date(guessUtcMs), timeZone);
  const firstPassMs = guessUtcMs - firstOffset;
  const secondOffset = getTimeZoneOffsetMs(new Date(firstPassMs), timeZone);
  return new Date(guessUtcMs - secondOffset);
}

interface ParsedDateValue {
  date: Date;
  isAllDay: boolean;
}

function parseIcsDateValue(
  rawValue: string,
  params: Record<string, string>,
  fallbackTimeZone: string,
): ParsedDateValue | null {
  const value = rawValue.trim();
  const valueType = (params.VALUE ?? '').toUpperCase();

  if (valueType === 'DATE' || /^\d{8}$/.test(value)) {
    const match = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const tz = resolveTimeZone(params.TZID, fallbackTimeZone);
    return {
      date: zonedWallClockToUtc({ year, month, day, hour: 0, minute: 0, second: 0 }, tz),
      isAllDay: true,
    };
  }

  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(value);
  if (!dtMatch) {
    return null;
  }

  const year = Number(dtMatch[1]);
  const month = Number(dtMatch[2]);
  const day = Number(dtMatch[3]);
  const hour = Number(dtMatch[4]);
  const minute = Number(dtMatch[5]);
  const second = Number(dtMatch[6]);
  const isUtc = dtMatch[7] === 'Z';

  if (isUtc) {
    return {
      date: new Date(Date.UTC(year, month - 1, day, hour, minute, second)),
      isAllDay: false,
    };
  }

  const tz = resolveTimeZone(params.TZID, fallbackTimeZone);
  return {
    date: zonedWallClockToUtc({ year, month, day, hour, minute, second }, tz),
    isAllDay: false,
  };
}

function parseIcsDurationMs(rawDuration: string): number | null {
  const match = ICS_DURATION_PATTERN.exec(rawDuration.trim());
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const weeks = Number(match[2] ?? 0);
  const days = Number(match[3] ?? 0);
  const hours = Number(match[4] ?? 0);
  const minutes = Number(match[5] ?? 0);
  const seconds = Number(match[6] ?? 0);
  const totalSeconds = weeks * 7 * 86_400 + days * 86_400 + hours * 3600 + minutes * 60 + seconds;
  return sign * totalSeconds * 1000;
}

function mapPartStat(rawStat: string | undefined): ParsedIcsAttendee['rsvpStatus'] {
  switch ((rawStat ?? '').toUpperCase()) {
    case 'ACCEPTED':
      return 'accepted';
    case 'DECLINED':
      return 'declined';
    case 'TENTATIVE':
      return 'maybe';
    default:
      return 'pending';
  }
}

function extractMeetingUrl(candidates: Array<string | undefined>): string {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const trimmed = candidate.trim();
    if (/^https:\/\//i.test(trimmed) && MEETING_URL_PATTERN.test(trimmed)) {
      const match = MEETING_URL_PATTERN.exec(trimmed);
      if (match?.[0]) return match[0].slice(0, 500);
    }
    const embedded = MEETING_URL_PATTERN.exec(trimmed);
    if (embedded?.[0]) {
      return embedded[0].slice(0, 500);
    }
  }
  return '';
}

function buildFallbackUid(title: string, startsAt: Date, index: number): string {
  let hash = 2166136261;
  const seed = `${title}|${startsAt.toISOString()}|${index}`;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `synthetic-${(hash >>> 0).toString(16)}`;
}

interface EventAccumulator {
  uid: string | null;
  recurrenceId: string | null;
  summary: string;
  description: string;
  location: string;
  url: string;
  conferenceUrl: string;
  dtStart: ContentLine | null;
  dtEnd: ContentLine | null;
  duration: string | null;
  rrule: string | null;
  exdates: ContentLine[];
  status: 'confirmed' | 'cancelled';
  attendees: ParsedIcsAttendee[];
  alarmMinutes: number | null;
}

function createEmptyEventAccumulator(): EventAccumulator {
  return {
    uid: null,
    recurrenceId: null,
    summary: '',
    description: '',
    location: '',
    url: '',
    conferenceUrl: '',
    dtStart: null,
    dtEnd: null,
    duration: null,
    rrule: null,
    exdates: [],
    status: 'confirmed',
    attendees: [],
    alarmMinutes: null,
  };
}

function finalizeEvent(
  acc: EventAccumulator,
  fallbackTimeZone: string,
  index: number,
): ParsedIcsEvent | null {
  if (!acc.dtStart) {
    return null;
  }

  const parsedStart = parseIcsDateValue(acc.dtStart.value, acc.dtStart.params, fallbackTimeZone);
  if (!parsedStart || Number.isNaN(parsedStart.date.getTime())) {
    return null;
  }

  let endsAt: Date;
  if (acc.dtEnd) {
    const parsedEnd = parseIcsDateValue(acc.dtEnd.value, acc.dtEnd.params, fallbackTimeZone);
    if (parsedEnd && !Number.isNaN(parsedEnd.date.getTime())) {
      if (
        parsedStart.isAllDay &&
        parsedEnd.isAllDay &&
        parsedEnd.date.getTime() > parsedStart.date.getTime()
      ) {
        endsAt = new Date(parsedEnd.date.getTime() - 60_000);
      } else {
        endsAt = parsedEnd.date;
      }
    } else {
      endsAt = new Date(
        parsedStart.date.getTime() + (parsedStart.isAllDay ? 86_340_000 : 1_800_000),
      );
    }
  } else if (acc.duration) {
    const durationMs = parseIcsDurationMs(acc.duration);
    if (durationMs && durationMs > 0) {
      endsAt = new Date(parsedStart.date.getTime() + durationMs);
    } else {
      endsAt = new Date(
        parsedStart.date.getTime() + (parsedStart.isAllDay ? 86_340_000 : 1_800_000),
      );
    }
  } else {
    endsAt = new Date(parsedStart.date.getTime() + (parsedStart.isAllDay ? 86_340_000 : 1_800_000));
  }

  if (endsAt.getTime() < parsedStart.date.getTime()) {
    endsAt = new Date(parsedStart.date.getTime() + 1_800_000);
  }

  const title = (acc.summary || 'Evento sem título').slice(0, 200);
  const baseUid = (acc.uid ?? '').trim() || buildFallbackUid(title, parsedStart.date, index);
  const externalUid = acc.recurrenceId ? `${baseUid}::${acc.recurrenceId.trim()}` : baseUid;

  const exdates: string[] = [];
  for (const exLine of acc.exdates) {
    const rawValues = exLine.value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    for (const rawItem of rawValues) {
      const parsedEx = parseIcsDateValue(rawItem, exLine.params, fallbackTimeZone);
      if (parsedEx && !Number.isNaN(parsedEx.date.getTime())) {
        exdates.push(parsedEx.date.toISOString());
      }
    }
  }

  const meetingUrl =
    acc.conferenceUrl && /^https:\/\//i.test(acc.conferenceUrl)
      ? acc.conferenceUrl.slice(0, 500)
      : extractMeetingUrl([acc.url, acc.location, acc.description]);

  return {
    externalUid: externalUid.slice(0, 240),
    title,
    description: acc.description.slice(0, 2000),
    location: acc.location.slice(0, 300),
    meetingUrl,
    startsAt: parsedStart.date,
    endsAt,
    isAllDay: parsedStart.isAllDay,
    reminderMinutes: acc.alarmMinutes ?? 10,
    rrule: acc.rrule ? acc.rrule.trim().slice(0, 500) : null,
    exdates,
    status: acc.status,
    attendees: acc.attendees.slice(0, 50),
  };
}

export function parseIcsCalendar(
  icsText: string,
  options?: {
    defaultTimeZone?: string;
    maxEvents?: number;
    sourceUrl?: string | null;
  },
): ParsedIcsCalendar {
  const defaultTz = resolveTimeZone(options?.defaultTimeZone, 'America/Sao_Paulo');
  const maxEvents = options?.maxEvents ?? MAX_IMPORT_EVENTS;
  const lines = unfoldIcsLines(icsText);

  let hasVCalendar = false;
  let calendarName: string | null = null;
  let calendarTimeZone: string | null = null;
  let prodId: string | null = null;
  const warnings: string[] = [];
  const rawEvents: EventAccumulator[] = [];

  const stack: string[] = [];
  let currentEvent: EventAccumulator | null = null;

  for (const rawLine of lines) {
    const parsed = parseContentLine(rawLine);
    if (!parsed) continue;

    if (parsed.name === 'BEGIN') {
      const component = parsed.value.trim().toUpperCase();
      stack.push(component);
      if (component === 'VCALENDAR') {
        hasVCalendar = true;
      } else if (component === 'VEVENT') {
        currentEvent = createEmptyEventAccumulator();
      }
      continue;
    }

    if (parsed.name === 'END') {
      const component = parsed.value.trim().toUpperCase();
      if (component === 'VEVENT' && currentEvent) {
        rawEvents.push(currentEvent);
        currentEvent = null;
      }
      if (stack[stack.length - 1] === component) {
        stack.pop();
      }
      continue;
    }

    const activeComponent = stack[stack.length - 1];

    if (activeComponent === 'VCALENDAR') {
      if (parsed.name === 'X-WR-CALNAME' && !calendarName) {
        calendarName = unescapeIcsText(parsed.value).slice(0, 60) || null;
      } else if (parsed.name === 'X-WR-TIMEZONE' && !calendarTimeZone) {
        calendarTimeZone = resolveTimeZone(parsed.value, defaultTz);
      } else if (parsed.name === 'PRODID' && !prodId) {
        prodId = parsed.value.trim().slice(0, 200);
      }
      continue;
    }

    if (activeComponent === 'VALARM' && currentEvent) {
      if (parsed.name === 'TRIGGER' && currentEvent.alarmMinutes === null) {
        const ms = parseIcsDurationMs(parsed.value);
        if (ms !== null) {
          const mins = Math.round(Math.abs(ms) / 60_000);
          currentEvent.alarmMinutes = Math.min(10080, Math.max(0, mins));
        }
      }
      continue;
    }

    if (activeComponent === 'VEVENT' && currentEvent) {
      switch (parsed.name) {
        case 'UID':
          currentEvent.uid = parsed.value.trim();
          break;
        case 'RECURRENCE-ID':
          currentEvent.recurrenceId = parsed.value.trim();
          break;
        case 'SUMMARY':
          currentEvent.summary = unescapeIcsText(parsed.value);
          break;
        case 'DESCRIPTION':
          currentEvent.description = unescapeIcsText(parsed.value);
          break;
        case 'LOCATION':
          currentEvent.location = unescapeIcsText(parsed.value);
          break;
        case 'URL':
          currentEvent.url = parsed.value.trim();
          break;
        case 'X-GOOGLE-CONFERENCE':
          currentEvent.conferenceUrl = parsed.value.trim();
          break;
        case 'DTSTART':
          currentEvent.dtStart = parsed;
          break;
        case 'DTEND':
          currentEvent.dtEnd = parsed;
          break;
        case 'DURATION':
          currentEvent.duration = parsed.value.trim();
          break;
        case 'RRULE':
          currentEvent.rrule = parsed.value.trim();
          break;
        case 'EXDATE':
          currentEvent.exdates.push(parsed);
          break;
        case 'STATUS':
          currentEvent.status =
            parsed.value.trim().toUpperCase() === 'CANCELLED' ? 'cancelled' : 'confirmed';
          break;
        case 'ATTENDEE': {
          const email = parsed.value
            .replace(/^mailto:/i, '')
            .trim()
            .toLowerCase();
          if (email.includes('@')) {
            const cn = parsed.params.CN ? unescapeIcsText(parsed.params.CN) : '';
            currentEvent.attendees.push({
              email,
              name: cn || (email.split('@')[0] ?? email),
              rsvpStatus: mapPartStat(parsed.params.PARTSTAT),
            });
          }
          break;
        }
        default:
          break;
      }
    }
  }

  if (!hasVCalendar) {
    throw new Error('Conteúdo iCalendar inválido: bloco VCALENDAR não encontrado.');
  }

  const effectiveTz = calendarTimeZone ?? defaultTz;
  const parsedEvents: ParsedIcsEvent[] = [];
  let skippedInvalid = 0;

  for (let idx = 0; idx < rawEvents.length; idx += 1) {
    if (parsedEvents.length >= maxEvents) {
      warnings.push(`Agenda truncada no limite máximo de ${maxEvents} eventos.`);
      break;
    }
    const candidate = rawEvents[idx];
    if (!candidate) continue;
    const finalized = finalizeEvent(candidate, effectiveTz, idx);
    if (finalized) {
      parsedEvents.push(finalized);
    } else {
      skippedInvalid += 1;
    }
  }

  if (skippedInvalid > 0) {
    warnings.push(`${skippedInvalid} evento(s) sem data válida foram ignorados.`);
  }

  return {
    calendarName,
    timeZone: effectiveTz,
    prodId,
    detectedProvider: detectCalendarProvider({ url: options?.sourceUrl, prodId }),
    events: parsedEvents,
    warnings,
  };
}
