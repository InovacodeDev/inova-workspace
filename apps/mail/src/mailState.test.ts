import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  loadInitialMailState,
  parseLocalIsoDate,
  saveMailState,
  syncMailUrl,
} from './web/components/mailState.ts';

function createMockWindow(initialSearch = '') {
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>();
  const location = { pathname: '/', search: initialSearch, hash: '' };
  const makeStorage = (map: Map<string, string>) => ({
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  });
  return {
    localStorage: makeStorage(localMap),
    sessionStorage: makeStorage(sessionMap),
    location,
    history: {
      pushState: () => {},
      replaceState: (_d: unknown, _t: string, url?: string | null) => {
        if (url) {
          const [, q = ''] = url.split('?');
          location.search = q ? `?${q}` : '';
        }
      },
    },
  };
}

void describe('mailState persistence', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  void it('restores last mail folder, filters, calendar view, and settings tab from storage', () => {
    const win = createMockWindow('');
    (globalThis as { window?: unknown }).window = win;

    saveMailState({
      section: 'mail',
      q: 'fatura',
      folder: 'archive',
      category: 'updates',
      labelId: '',
      unread: true,
      attachment: true,
      threadId: 'thread-42',
      calView: 'month',
      calDate: '2026-11-19',
      settingsTab: 'signatures',
    });

    const loaded = loadInitialMailState();
    assert.equal(loaded.source, 'storage');
    assert.equal(loaded.state.folder, 'archive');
    assert.equal(loaded.state.unread, true);
    assert.equal(loaded.state.attachment, true);
    assert.equal(loaded.state.threadId, 'thread-42');
    assert.equal(loaded.state.q, 'fatura');

    syncMailUrl(loaded.state, 'replace');
    assert.equal(
      win.location.search,
      '?q=fatura&folder=archive&unread=1&attachment=1&thread=thread-42',
    );
  });

  void it('respects ?section=settings from external apps and parses calendar dates safely', () => {
    const win = createMockWindow('?section=settings&tab=storage');
    (globalThis as { window?: unknown }).window = win;

    saveMailState({
      section: 'calendar',
      q: '',
      folder: 'inbox',
      category: 'primary',
      labelId: '',
      unread: false,
      attachment: false,
      threadId: '',
      calView: 'day',
      calDate: '2026-11-19',
      settingsTab: 'appearance',
    });

    const loaded = loadInitialMailState();
    assert.equal(loaded.source, 'url');
    assert.equal(loaded.state.section, 'settings');
    assert.equal(loaded.state.settingsTab, 'storage');

    const date = parseLocalIsoDate('2026-11-19');
    assert.ok(date);
    assert.equal(date.getFullYear(), 2026);
    assert.equal(date.getMonth(), 10);
    assert.equal(date.getDate(), 19);
    assert.equal(parseLocalIsoDate('invalid'), null);
  });
});
