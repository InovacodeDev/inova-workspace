import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  loadInitialAdminState,
  saveAdminState,
  syncAdminUrl,
} from './web/components/adminState.ts';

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

void describe('adminState persistence', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  void it('restores last admin section and audit/account filters from storage', () => {
    const win = createMockWindow('');
    (globalThis as { window?: unknown }).window = win;

    saveAdminState({
      section: 'audit',
      accountsQ: 'tito',
      accountsStatus: 'active',
      auditAction: 'account.create',
      auditActor: 'admin@inovacode.dev',
      auditTarget: '',
      auditStatus: 'failure',
    });

    const loaded = loadInitialAdminState();
    assert.equal(loaded.source, 'storage');
    assert.equal(loaded.state.section, 'audit');
    assert.equal(loaded.state.auditAction, 'account.create');
    assert.equal(loaded.state.auditStatus, 'failure');

    syncAdminUrl(loaded.state, 'replace');
    assert.equal(
      win.location.search,
      '?section=audit&auditAction=account.create&auditActor=admin%40inovacode.dev&auditStatus=failure',
    );
  });

  void it('prefers URL section and accounts filter over stored state', () => {
    const win = createMockWindow('?section=accounts&accountsQ=maria&accountsStatus=pending');
    (globalThis as { window?: unknown }).window = win;

    saveAdminState({
      section: 'connectors',
      accountsQ: '',
      accountsStatus: 'all',
      auditAction: '',
      auditActor: '',
      auditTarget: '',
      auditStatus: 'all',
    });

    const loaded = loadInitialAdminState();
    assert.equal(loaded.source, 'url');
    assert.equal(loaded.state.section, 'accounts');
    assert.equal(loaded.state.accountsQ, 'maria');
    assert.equal(loaded.state.accountsStatus, 'pending');
  });
});
