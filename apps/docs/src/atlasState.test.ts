import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  loadAtlasExpandedNodes,
  loadInitialAtlasState,
  resolveSpaceByIdentifier,
  saveAtlasExpandedNodes,
  saveAtlasState,
  syncAtlasUrl,
} from './web/components/atlasState.ts';
import type { DocSpaceItem } from './web/components/types.ts';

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

void describe('atlasState persistence', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  void it('restores last space, page, search, and expanded tree nodes', () => {
    const win = createMockWindow('');
    (globalThis as { window?: unknown }).window = win;

    saveAtlasState({
      section: 'page',
      space: 'GERAL',
      page: 'page-arch',
      q: 'durable objects',
    });
    saveAtlasExpandedNodes({ 'page-root': false, 'page-child': true });

    const loaded = loadInitialAtlasState();
    assert.equal(loaded.source, 'storage');
    assert.deepEqual(loaded.state, {
      section: 'page',
      space: 'GERAL',
      page: 'page-arch',
      q: 'durable objects',
    });
    assert.deepEqual(loadAtlasExpandedNodes(), {
      'page-root': false,
      'page-child': true,
    });
  });

  void it('infers page section from ?page= URL param and syncs space/page cleanly', () => {
    const win = createMockWindow('?space=ENG&page=runbook-mcp');
    (globalThis as { window?: unknown }).window = win;

    const loaded = loadInitialAtlasState();
    assert.equal(loaded.source, 'url');
    assert.equal(loaded.state.section, 'page');
    assert.equal(loaded.state.space, 'ENG');
    assert.equal(loaded.state.page, 'runbook-mcp');

    syncAtlasUrl(loaded.state, 'replace');
    assert.equal(win.location.search, '?space=ENG&section=page&page=runbook-mcp');

    const spaces = [
      { id: 'sp-1', key: 'GERAL' },
      { id: 'sp-2', key: 'ENG' },
    ] as unknown as DocSpaceItem[];
    assert.equal(resolveSpaceByIdentifier(spaces, 'eng')?.id, 'sp-2');
    assert.equal(resolveSpaceByIdentifier(spaces, 'deleted')?.id, 'sp-1');
  });
});
