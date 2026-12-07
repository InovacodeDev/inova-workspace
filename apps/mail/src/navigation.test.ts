import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMailNavUrl,
  DEFAULT_MAIL_NAV,
  formatLocalIsoDate,
  isValidIsoDate,
  parseLocalIsoDate,
  parseMailNavFromSearch,
  parseMailNavFromStorage,
  resolveInitialMailNav,
} from './web/components/navigation.ts';

void describe('InovaMail navigation persistence', async () => {
  await it('prioritizes URL parameters over localStorage', () => {
    const resolved = resolveInitialMailNav({
      search: '?section=settings&tab=storage',
      storedRaw: JSON.stringify({
        ...DEFAULT_MAIL_NAV,
        section: 'calendar',
        calendarView: 'month',
      }),
    });

    assert.equal(resolved.section, 'settings');
    assert.equal(resolved.settingsTab, 'storage');
  });

  await it('restores last mail folder, category, label, and thread from localStorage', () => {
    const resolved = resolveInitialMailNav({
      search: '',
      storedRaw: JSON.stringify({
        ...DEFAULT_MAIL_NAV,
        section: 'mail',
        folder: 'sent',
        threadId: 'thread-123',
      }),
    });

    assert.equal(resolved.section, 'mail');
    assert.equal(resolved.folder, 'sent');
    assert.equal(resolved.threadId, 'thread-123');
  });

  await it('validates calendar ISO dates and handles corrupted storage', () => {
    assert.equal(isValidIsoDate('2026-12-07'), true);
    assert.equal(isValidIsoDate('2026-02-31'), false);
    assert.equal(isValidIsoDate('not-a-date'), false);

    const parsed = parseLocalIsoDate('2026-12-07');
    assert.ok(parsed);
    assert.equal(formatLocalIsoDate(parsed), '2026-12-07');

    assert.equal(parseMailNavFromStorage('{broken'), null);
    assert.deepEqual(resolveInitialMailNav({ search: '', storedRaw: '{broken' }), DEFAULT_MAIL_NAV);
  });

  await it('infers section from view/date or tab query params', () => {
    const cal = parseMailNavFromSearch('?view=month&date=2026-12-15');
    assert.ok(cal);
    assert.equal(cal.section, 'calendar');
    assert.equal(cal.calendarView, 'month');
    assert.equal(cal.calendarDate, '2026-12-15');

    const settings = parseMailNavFromSearch('?tab=privacy');
    assert.ok(settings);
    assert.equal(settings.section, 'settings');
    assert.equal(settings.settingsTab, 'privacy');
  });

  await it('serializes clean URLs for mail, calendar, and settings while keeping external params', () => {
    assert.equal(
      buildMailNavUrl({
        pathname: '/',
        search: '?utm=launcher&section=settings&tab=storage',
        hash: '',
        state: {
          ...DEFAULT_MAIL_NAV,
          section: 'mail',
          folder: 'inbox',
          category: 'updates',
          threadId: 'thr-9',
        },
      }),
      '/?utm=launcher&category=updates&thread=thr-9',
    );

    assert.equal(
      buildMailNavUrl({
        pathname: '/',
        search: '?folder=sent&thread=thr-9',
        hash: '',
        state: {
          ...DEFAULT_MAIL_NAV,
          section: 'calendar',
          calendarView: 'month',
          calendarDate: '2026-12-07',
        },
      }),
      '/?section=calendar&view=month&date=2026-12-07',
    );

    assert.equal(
      buildMailNavUrl({
        pathname: '/',
        search: '?section=calendar&view=month',
        hash: '',
        state: {
          ...DEFAULT_MAIL_NAV,
          section: 'settings',
          settingsTab: 'privacy',
        },
      }),
      '/?section=settings&tab=privacy',
    );
  });
});
