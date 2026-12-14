import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildIcsInvite,
  CalendarUrlValidationError,
  detectCalendarProvider,
  expandEventOccurrences,
  fetchCalendarIcs,
  maskCalendarSourceUrl,
  normalizeAndValidateCalendarUrl,
  parseIcsCalendar,
} from './index.ts';

void describe('buildIcsInvite', async () => {
  await it('generates RFC 5545 VCALENDAR payload', () => {
    const ics = buildIcsInvite({
      uid: 'evt-1@inovacode.dev',
      title: 'Daily NovaCode',
      description: 'Alinhamento\nSprint',
      location: 'Meet',
      startsAt: new Date('2026-11-17T13:00:00.000Z'),
      endsAt: new Date('2026-11-17T13:30:00.000Z'),
      organizerEmail: 'tiago@inovacode.dev',
      attendeeEmails: ['equipe@inovacode.dev'],
    });

    assert.match(ics, /METHOD:REQUEST/);
    assert.match(ics, /DTSTART:20261117T130000Z/);
    assert.match(ics, /SUMMARY:Daily NovaCode/);
    assert.match(ics, /DESCRIPTION:Alinhamento\\nSprint/);
    assert.match(ics, /ATTENDEE;RSVP=TRUE:mailto:equipe@inovacode.dev/);
  });
});

void describe('calendar URL validation and SSRF protection', async () => {
  await it('normalizes webcal and webcals URLs to https', () => {
    const apple = normalizeAndValidateCalendarUrl(
      'webcal://p42-caldav.icloud.com/published/2/secret-token',
    );
    assert.equal(apple.protocol, 'https:');
    assert.equal(apple.hostname, 'p42-caldav.icloud.com');

    const secureWebcal = normalizeAndValidateCalendarUrl(
      'webcals://calendar.google.com/calendar/ical/user%40gmail.com/private-abc/basic.ics',
    );
    assert.equal(secureWebcal.protocol, 'https:');
    assert.equal(secureWebcal.hostname, 'calendar.google.com');
  });

  await it('blocks insecure schemes, private IPs, localhost, credentials, and custom ports', () => {
    const blockedUrls = [
      'http://calendar.google.com/calendar/ical/basic.ics',
      'file:///etc/passwd',
      'https://localhost/feed.ics',
      'https://127.0.0.1/feed.ics',
      'https://10.0.0.5/feed.ics',
      'https://192.168.1.10/feed.ics',
      'https://172.16.0.1/feed.ics',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/feed.ics',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://user:pass@calendar.google.com/basic.ics',
      'https://calendar.google.com:8443/basic.ics',
      'https://intranet/feed.ics',
      'https://2130706433/feed.ics',
    ];

    for (const url of blockedUrls) {
      assert.throws(
        () => normalizeAndValidateCalendarUrl(url),
        CalendarUrlValidationError,
        `Expected URL to be blocked: ${url}`,
      );
    }
  });

  await it('detects Google, Apple, Samsung, Outlook, and generic providers', () => {
    assert.equal(
      detectCalendarProvider({
        url: 'https://calendar.google.com/calendar/ical/x/private-123/basic.ics',
      }),
      'google',
    );
    assert.equal(
      detectCalendarProvider({
        url: 'webcal://p24-caldav.icloud.com/published/2/token',
      }),
      'apple',
    );
    assert.equal(
      detectCalendarProvider({
        prodId: '-//Samsung Electronics//Samsung Calendar//EN',
      }),
      'samsung',
    );
    assert.equal(
      detectCalendarProvider({
        url: 'https://outlook.live.com/owa/calendar/000/cid/calendar.ics',
      }),
      'outlook',
    );
    assert.equal(
      detectCalendarProvider({
        url: 'https://cal.nextcloud.example.com/remote.php/dav/public-calendars/abc?export',
      }),
      'other',
    );
  });

  await it('masks private calendar URLs to host only', () => {
    assert.equal(
      maskCalendarSourceUrl(
        'https://calendar.google.com/calendar/ical/tito%40gmail.com/private-secret-999/basic.ics',
      ),
      'https://calendar.google.com/•••',
    );
    assert.equal(maskCalendarSourceUrl(null), null);
  });

  await it('validates redirects, ETag 304, and max payload size during fetchCalendarIcs', async () => {
    const blockedRedirectFetch: typeof fetch = () =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: 'https://127.0.0.1/internal.ics' },
        }),
      );

    await assert.rejects(
      () =>
        fetchCalendarIcs('https://calendar.google.com/calendar/ical/basic.ics', {
          fetcher: blockedRedirectFetch,
        }),
      (err: unknown) => err instanceof CalendarUrlValidationError && err.code === 'blocked_host',
    );

    const notModifiedFetch: typeof fetch = (_input, init) => {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('if-none-match'), '"etag-v1"');
      return Promise.resolve(new Response(null, { status: 304, headers: { etag: '"etag-v1"' } }));
    };

    const cached = await fetchCalendarIcs('https://calendar.google.com/calendar/ical/basic.ics', {
      etag: '"etag-v1"',
      fetcher: notModifiedFetch,
    });
    assert.equal(cached.notModified, true);
    assert.equal(cached.etag, '"etag-v1"');

    const oversizedFetch: typeof fetch = () =>
      Promise.resolve(new Response('x'.repeat(2048), { status: 200 }));

    await assert.rejects(
      () =>
        fetchCalendarIcs('https://calendar.google.com/calendar/ical/basic.ics', {
          fetcher: oversizedFetch,
          maxBytes: 1024,
        }),
      (err: unknown) =>
        err instanceof CalendarUrlValidationError && err.code === 'payload_too_large',
    );
  });
});

void describe('parseIcsCalendar', async () => {
  await it('parses Google, Apple, Samsung, and Outlook VCALENDAR entries accurately', () => {
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
      'X-WR-CALNAME:Pessoal\\, Família',
      'X-WR-TIMEZONE:America/Sao_Paulo',
      'BEGIN:VEVENT',
      'UID:google-evt-1@google.com',
      'DTSTART;TZID=America/Sao_Paulo:20261215T090000',
      'DTEND;TZID=America/Sao_Paulo:20261215T103000',
      'SUMMARY:Consulta médica',
      'DESCRIPTION:Levar exames\\nClinica ',
      ' Central',
      'LOCATION:Av. Paulista\\, 1000',
      'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij',
      'ATTENDEE;CN="Ana Silva";PARTSTAT=ACCEPTED:mailto:ana@inovacode.dev',
      'ATTENDEE;CN=Carlos;PARTSTAT=TENTATIVE:mailto:carlos@inovacode.dev',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT30M',
      'END:VALARM',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:holiday-natal',
      'DTSTART;VALUE=DATE:20261225',
      'DTEND;VALUE=DATE:20261226',
      'SUMMARY:Natal',
      'RRULE:FREQ=YEARLY',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:outlook-evt-1',
      'DTSTART;TZID=E. South America Standard Time:20261216T140000',
      'DURATION:PT45M',
      'SUMMARY:Alinhamento Outlook',
      'STATUS:CANCELLED',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const parsed = parseIcsCalendar(sampleIcs);

    assert.equal(parsed.calendarName, 'Pessoal, Família');
    assert.equal(parsed.timeZone, 'America/Sao_Paulo');
    assert.equal(parsed.detectedProvider, 'google');
    assert.equal(parsed.events.length, 3);

    const first = parsed.events[0];
    assert.ok(first);
    assert.equal(first.externalUid, 'google-evt-1@google.com');
    assert.equal(first.title, 'Consulta médica');
    assert.equal(first.description, 'Levar exames\nClinica Central');
    assert.equal(first.location, 'Av. Paulista, 1000');
    assert.equal(first.meetingUrl, 'https://meet.google.com/abc-defg-hij');
    assert.equal(first.startsAt.toISOString(), '2026-12-15T12:00:00.000Z');
    assert.equal(first.endsAt.toISOString(), '2026-12-15T13:30:00.000Z');
    assert.equal(first.isAllDay, false);
    assert.equal(first.reminderMinutes, 30);
    assert.equal(first.attendees.length, 2);
    assert.equal(first.attendees[0]?.rsvpStatus, 'accepted');
    assert.equal(first.attendees[1]?.rsvpStatus, 'maybe');

    const second = parsed.events[1];
    assert.ok(second);
    assert.equal(second.isAllDay, true);
    assert.equal(second.rrule, 'FREQ=YEARLY');
    assert.equal(second.endsAt.getTime() > second.startsAt.getTime(), true);
    assert.equal(second.endsAt.getTime() - second.startsAt.getTime(), 86_340_000);

    const third = parsed.events[2];
    assert.ok(third);
    assert.equal(third.startsAt.toISOString(), '2026-12-16T17:00:00.000Z');
    assert.equal(third.endsAt.toISOString(), '2026-12-16T17:45:00.000Z');
    assert.equal(third.status, 'cancelled');
  });

  await it('rejects payloads without VCALENDAR block', () => {
    assert.throws(() => parseIcsCalendar('<html>not a calendar</html>'));
  });
});

void describe('expandEventOccurrences', async () => {
  await it('expands weekly BYDAY rules and respects EXDATE exclusions', () => {
    const occurrences = expandEventOccurrences(
      {
        startsAt: new Date('2026-01-05T12:00:00.000Z'),
        endsAt: new Date('2026-01-05T13:00:00.000Z'),
        rrule: 'FREQ=WEEKLY;BYDAY=MO,WE',
        exdates: ['2026-12-16T12:00:00.000Z'],
      },
      new Date('2026-12-14T00:00:00.000Z'),
      new Date('2026-12-22T00:00:00.000Z'),
    );

    assert.deepEqual(
      occurrences.map((item) => item.startsAt.toISOString()),
      ['2026-12-14T12:00:00.000Z', '2026-12-21T12:00:00.000Z'],
    );
  });

  await it('expands yearly and monthly nth-weekday rules inside requested window', () => {
    const yearly = expandEventOccurrences(
      {
        startsAt: new Date('2020-12-25T03:00:00.000Z'),
        endsAt: new Date('2020-12-26T02:59:00.000Z'),
        rrule: 'FREQ=YEARLY',
      },
      new Date('2026-12-01T00:00:00.000Z'),
      new Date('2026-12-31T23:59:59.000Z'),
    );
    assert.equal(yearly.length, 1);
    assert.equal(yearly[0]?.startsAt.toISOString(), '2026-12-25T03:00:00.000Z');

    const monthly = expandEventOccurrences(
      {
        startsAt: new Date('2026-01-05T14:00:00.000Z'),
        endsAt: new Date('2026-01-05T15:00:00.000Z'),
        rrule: 'FREQ=MONTHLY;BYDAY=1MO',
      },
      new Date('2026-12-01T00:00:00.000Z'),
      new Date('2026-12-31T23:59:59.000Z'),
    );
    assert.equal(monthly.length, 1);
    assert.equal(monthly[0]?.startsAt.toISOString(), '2026-12-07T14:00:00.000Z');
  });
});
