import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  FLOW_STATE_STORAGE_KEY,
  loadInitialFlowState,
  parseFlowUrlParams,
  readProjectBoardFilters,
  resolveEffectiveBoardScope,
  resolveIssueIdByIdentifier,
  resolveProjectByIdentifier,
  saveFlowState,
  syncFlowUrl,
  writeProjectBoardFilters,
} from './web/components/flowState.ts';
import type { KanbanIssueItem, KanbanProjectItem } from './web/components/types.ts';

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
      pushState: (_d: unknown, _t: string, url?: string | null) => {
        if (url) {
          const [, q = ''] = url.split('?');
          location.search = q ? `?${q}` : '';
        }
      },
      replaceState: (_d: unknown, _t: string, url?: string | null) => {
        if (url) {
          const [, q = ''] = url.split('?');
          location.search = q ? `?${q}` : '';
        }
      },
    },
  };
}

void describe('flowState persistence', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  void it('restores last saved project, section, and filters from storage when URL has no params', () => {
    const win = createMockWindow('');
    (globalThis as { window?: unknown }).window = win;

    saveFlowState({
      project: 'INOVA',
      section: 'backlog',
      q: 'priority:high',
      issue: 'INOVA-11',
      scope: 'all',
      mine: true,
      epic: 'INOVA-1',
      ghKind: 'pull_request',
      ghState: 'open',
    });

    const loaded = loadInitialFlowState();
    assert.equal(loaded.source, 'storage');
    assert.equal(loaded.state.project, 'INOVA');
    assert.equal(loaded.state.section, 'backlog');
    assert.equal(loaded.state.q, 'priority:high');
    assert.equal(loaded.state.mine, true);
  });

  void it('gives explicit URL params precedence over storage and syncs URL', () => {
    const win = createMockWindow('?project=MMB&section=board&mine=1&scope=all&epic=MMB-2');
    (globalThis as { window?: unknown }).window = win;
    win.localStorage.setItem(
      FLOW_STATE_STORAGE_KEY,
      JSON.stringify({ project: 'INOVA', section: 'metrics', mine: false }),
    );

    const loaded = loadInitialFlowState();
    assert.equal(loaded.source, 'url');
    assert.equal(loaded.state.project, 'MMB');
    assert.equal(loaded.state.section, 'board');
    assert.equal(loaded.state.mine, true);
    assert.equal(loaded.state.scope, 'all');
    assert.equal(loaded.state.epic, 'MMB-2');

    syncFlowUrl({ ...loaded.state, q: 'status:todo' }, 'replace');
    assert.equal(win.location.search, '?project=MMB&q=status%3Atodo&scope=all&mine=1&epic=MMB-2');
    const reparsed = parseFlowUrlParams(new URLSearchParams(win.location.search));
    assert.equal(reparsed.project, 'MMB');
    assert.equal(reparsed.q, 'status:todo');
    assert.equal(reparsed.mine, true);
  });

  void it('persists per-project board filters and resolves project/issue identifiers safely', () => {
    const win = createMockWindow('');
    (globalThis as { window?: unknown }).window = win;

    writeProjectBoardFilters('proj-inova', {
      scope: 'all',
      mine: true,
      epic: 'INOVA-1',
    });
    assert.deepEqual(readProjectBoardFilters('proj-inova'), {
      scope: 'all',
      mine: true,
      epic: 'INOVA-1',
    });

    const projects = [
      { id: 'proj-inova', key: 'INOVA', activeSprint: { id: 's1' } },
      { id: 'proj-mmb', key: 'MMB', activeSprint: null },
    ] as unknown as KanbanProjectItem[];

    assert.equal(resolveProjectByIdentifier(projects, 'inova')?.id, 'proj-inova');
    assert.equal(resolveProjectByIdentifier(projects, 'missing')?.id, 'proj-inova');
    assert.equal(resolveEffectiveBoardScope(projects[0]!, ''), 'active_sprint');
    assert.equal(resolveEffectiveBoardScope(projects[0]!, 'all'), 'all');
    assert.equal(resolveEffectiveBoardScope(projects[1]!, 'active_sprint'), 'all');

    const issues = [{ id: 'uuid-11', issueKey: 'INOVA-11' }] as unknown as KanbanIssueItem[];
    assert.equal(resolveIssueIdByIdentifier(issues, 'inova-11'), 'uuid-11');
    assert.equal(resolveIssueIdByIdentifier(issues, 'unknown-99'), null);
  });
});
