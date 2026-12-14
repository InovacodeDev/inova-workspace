export interface RecurringEventInput {
  startsAt: Date;
  endsAt: Date;
  rrule: string | null;
  exdates?: string[];
}

export interface ExpandedOccurrence {
  startsAt: Date;
  endsAt: Date;
  occurrenceKey: string;
}

type RruleFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

interface ParsedRrule {
  freq: RruleFreq;
  interval: number;
  count: number | null;
  until: Date | null;
  byDay: Array<{ weekday: number; nth: number | null }>;
  byMonthDay: number[];
  byMonth: number[];
}

const WEEKDAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

const MAX_SAFETY_ITERATIONS = 5000;
const DAY_MS = 86_400_000;

function parseUntilDate(raw: string): Date | null {
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  if (dateOnly) {
    return new Date(
      Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 23, 59, 59),
    );
  }
  const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(raw);
  if (dt) {
    return new Date(
      Date.UTC(
        Number(dt[1]),
        Number(dt[2]) - 1,
        Number(dt[3]),
        Number(dt[4]),
        Number(dt[5]),
        Number(dt[6]),
      ),
    );
  }
  return null;
}

function parseRruleString(rrule: string): ParsedRrule | null {
  const tokens = rrule.trim().toUpperCase().split(';').filter(Boolean);

  let freq: RruleFreq | null = null;
  let interval = 1;
  let count: number | null = null;
  let until: Date | null = null;
  const byDay: Array<{ weekday: number; nth: number | null }> = [];
  const byMonthDay: number[] = [];
  const byMonth: number[] = [];

  for (const token of tokens) {
    const [key, value] = token.split('=');
    if (!key || !value) continue;

    if (key === 'FREQ') {
      if (value === 'DAILY' || value === 'WEEKLY' || value === 'MONTHLY' || value === 'YEARLY') {
        freq = value;
      }
    } else if (key === 'INTERVAL') {
      const n = Number(value);
      if (Number.isInteger(n) && n >= 1 && n <= 1000) {
        interval = n;
      }
    } else if (key === 'COUNT') {
      const n = Number(value);
      if (Number.isInteger(n) && n >= 1 && n <= 10000) {
        count = n;
      }
    } else if (key === 'UNTIL') {
      until = parseUntilDate(value);
    } else if (key === 'BYDAY') {
      for (const item of value.split(',')) {
        const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item.trim());
        if (!match) continue;
        const code = match[2];
        const weekday = code ? WEEKDAY_MAP[code] : undefined;
        if (weekday === undefined) continue;
        const nth = match[1] ? Number(match[1]) : null;
        byDay.push({ weekday, nth });
      }
    } else if (key === 'BYMONTHDAY') {
      for (const item of value.split(',')) {
        const n = Number(item.trim());
        if (Number.isInteger(n) && n >= 1 && n <= 31) {
          byMonthDay.push(n);
        }
      }
    } else if (key === 'BYMONTH') {
      for (const item of value.split(',')) {
        const n = Number(item.trim());
        if (Number.isInteger(n) && n >= 1 && n <= 12) {
          byMonth.push(n);
        }
      }
    }
  }

  if (!freq) {
    return null;
  }

  return { freq, interval, count, until, byDay, byMonthDay, byMonth };
}

function getDaysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function resolveNthWeekdayInMonth(
  year: number,
  monthIndex: number,
  weekday: number,
  nth: number,
): number | null {
  const daysInMonth = getDaysInUtcMonth(year, monthIndex);
  const matches: number[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    if (new Date(Date.UTC(year, monthIndex, day)).getUTCDay() === weekday) {
      matches.push(day);
    }
  }
  if (nth > 0) {
    return matches[nth - 1] ?? null;
  }
  if (nth < 0) {
    return matches[matches.length + nth] ?? null;
  }
  return null;
}

function isExcluded(candidate: Date, exdateSet: Set<string>): boolean {
  if (exdateSet.size === 0) return false;
  if (exdateSet.has(candidate.toISOString())) return true;
  const dateOnly = candidate.toISOString().slice(0, 10);
  return exdateSet.has(dateOnly);
}

export function expandEventOccurrences(
  input: RecurringEventInput,
  windowStart: Date,
  windowEnd: Date,
  maxOccurrences = 200,
): ExpandedOccurrence[] {
  const durationMs = Math.max(0, input.endsAt.getTime() - input.startsAt.getTime());

  if (!input.rrule) {
    if (
      input.endsAt.getTime() >= windowStart.getTime() &&
      input.startsAt.getTime() <= windowEnd.getTime()
    ) {
      return [
        {
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          occurrenceKey: input.startsAt.toISOString(),
        },
      ];
    }
    return [];
  }

  const rule = parseRruleString(input.rrule);
  if (!rule) {
    if (
      input.endsAt.getTime() >= windowStart.getTime() &&
      input.startsAt.getTime() <= windowEnd.getTime()
    ) {
      return [
        {
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          occurrenceKey: input.startsAt.toISOString(),
        },
      ];
    }
    return [];
  }

  const exdateSet = new Set<string>();
  for (const rawEx of input.exdates ?? []) {
    exdateSet.add(rawEx);
    if (rawEx.length >= 10) {
      exdateSet.add(rawEx.slice(0, 10));
    }
  }

  const results: ExpandedOccurrence[] = [];
  const startMs = input.startsAt.getTime();
  const effectiveEndMs = rule.until
    ? Math.min(windowEnd.getTime(), rule.until.getTime())
    : windowEnd.getTime();

  if (startMs > effectiveEndMs) {
    return [];
  }

  let emittedCount = 0;

  const tryPush = (candidateStart: Date): boolean => {
    const candidateMs = candidateStart.getTime();
    if (candidateMs < startMs) return true;
    if (rule.until && candidateMs > rule.until.getTime()) return false;
    if (candidateMs > windowEnd.getTime()) return false;

    emittedCount += 1;
    if (rule.count !== null && emittedCount > rule.count) {
      return false;
    }

    if (!isExcluded(candidateStart, exdateSet)) {
      const candidateEnd = new Date(candidateMs + durationMs);
      if (candidateEnd.getTime() >= windowStart.getTime() && candidateMs <= windowEnd.getTime()) {
        results.push({
          startsAt: candidateStart,
          endsAt: candidateEnd,
          occurrenceKey: candidateStart.toISOString(),
        });
      }
    }

    return results.length < maxOccurrences && (rule.count === null || emittedCount < rule.count);
  };

  if (rule.freq === 'DAILY') {
    const stepMs = rule.interval * DAY_MS;
    let stepIndex = 0;
    if (rule.count === null && windowStart.getTime() - durationMs > startMs) {
      stepIndex = Math.max(0, Math.floor((windowStart.getTime() - durationMs - startMs) / stepMs));
    }
    for (let iter = 0; iter < MAX_SAFETY_ITERATIONS; iter += 1) {
      const candidate = new Date(startMs + (stepIndex + iter) * stepMs);
      if (!tryPush(candidate)) break;
    }
    return results;
  }

  if (rule.freq === 'WEEKLY') {
    const weekdays =
      rule.byDay.length > 0
        ? Array.from(new Set(rule.byDay.map((entry) => entry.weekday))).sort((a, b) => a - b)
        : [input.startsAt.getUTCDay()];
    const weekStepMs = rule.interval * 7 * DAY_MS;
    const baseWeekStartMs = startMs - input.startsAt.getUTCDay() * DAY_MS;

    let weekIndex = 0;
    if (rule.count === null && windowStart.getTime() - durationMs > baseWeekStartMs) {
      weekIndex = Math.max(
        0,
        Math.floor((windowStart.getTime() - durationMs - baseWeekStartMs) / weekStepMs) - 1,
      );
    }

    for (let iter = 0; iter < MAX_SAFETY_ITERATIONS; iter += 1) {
      const weekOriginMs = baseWeekStartMs + (weekIndex + iter) * weekStepMs;
      if (weekOriginMs > effectiveEndMs + 7 * DAY_MS) break;
      let keepGoing = true;
      for (const wd of weekdays) {
        const candidate = new Date(weekOriginMs + wd * DAY_MS);
        if (!tryPush(candidate)) {
          keepGoing = false;
          break;
        }
      }
      if (!keepGoing) break;
    }
    return results;
  }

  const startYear = input.startsAt.getUTCFullYear();
  const startMonth = input.startsAt.getUTCMonth();
  const startDay = input.startsAt.getUTCDate();
  const startHours = input.startsAt.getUTCHours();
  const startMinutes = input.startsAt.getUTCMinutes();
  const startSeconds = input.startsAt.getUTCSeconds();

  if (rule.freq === 'MONTHLY') {
    let monthOffset = 0;
    if (rule.count === null && windowStart.getTime() > startMs) {
      const diffMonths =
        (windowStart.getUTCFullYear() - startYear) * 12 + (windowStart.getUTCMonth() - startMonth);
      if (diffMonths > rule.interval) {
        monthOffset = Math.floor(diffMonths / rule.interval) * rule.interval - rule.interval;
      }
    }

    for (let iter = 0; iter < MAX_SAFETY_ITERATIONS; iter += 1) {
      const totalMonths = startYear * 12 + startMonth + monthOffset + iter * rule.interval;
      const year = Math.floor(totalMonths / 12);
      const month = totalMonths % 12;
      if (Date.UTC(year, month, 1) > effectiveEndMs + DAY_MS) break;

      const candidateDays: number[] = [];
      if (rule.byDay.length > 0) {
        for (const item of rule.byDay) {
          if (item.nth !== null) {
            const resolved = resolveNthWeekdayInMonth(year, month, item.weekday, item.nth);
            if (resolved !== null) candidateDays.push(resolved);
          } else {
            const daysInMonth = getDaysInUtcMonth(year, month);
            for (let d = 1; d <= daysInMonth; d += 1) {
              if (new Date(Date.UTC(year, month, d)).getUTCDay() === item.weekday) {
                candidateDays.push(d);
              }
            }
          }
        }
      } else if (rule.byMonthDay.length > 0) {
        const daysInMonth = getDaysInUtcMonth(year, month);
        for (const d of rule.byMonthDay) {
          if (d <= daysInMonth) candidateDays.push(d);
        }
      } else {
        const daysInMonth = getDaysInUtcMonth(year, month);
        if (startDay <= daysInMonth) {
          candidateDays.push(startDay);
        }
      }

      candidateDays.sort((a, b) => a - b);
      let keepGoing = true;
      for (const day of candidateDays) {
        const candidate = new Date(
          Date.UTC(year, month, day, startHours, startMinutes, startSeconds),
        );
        if (!tryPush(candidate)) {
          keepGoing = false;
          break;
        }
      }
      if (!keepGoing) break;
    }
    return results;
  }

  let yearOffset = 0;
  if (rule.count === null && windowStart.getTime() > startMs) {
    const diffYears = windowStart.getUTCFullYear() - startYear;
    if (diffYears > rule.interval) {
      yearOffset = Math.floor(diffYears / rule.interval) * rule.interval - rule.interval;
    }
  }

  const targetMonths =
    rule.byMonth.length > 0 ? rule.byMonth.map((m) => m - 1).sort((a, b) => a - b) : [startMonth];

  for (let iter = 0; iter < MAX_SAFETY_ITERATIONS; iter += 1) {
    const year = startYear + yearOffset + iter * rule.interval;
    if (Date.UTC(year, 0, 1) > effectiveEndMs + DAY_MS) break;
    let keepGoing = true;
    for (const month of targetMonths) {
      const daysInMonth = getDaysInUtcMonth(year, month);
      const day = Math.min(startDay, daysInMonth);
      const candidate = new Date(
        Date.UTC(year, month, day, startHours, startMinutes, startSeconds),
      );
      if (!tryPush(candidate)) {
        keepGoing = false;
        break;
      }
    }
    if (!keepGoing) break;
  }

  return results;
}
