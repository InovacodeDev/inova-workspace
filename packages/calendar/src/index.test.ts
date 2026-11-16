import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildIcsInvite } from './index.ts';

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
