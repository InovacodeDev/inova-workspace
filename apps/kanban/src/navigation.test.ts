import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildKanbanNavUrl,
  DEFAULT_KANBAN_NAV,
  parseKanbanNavFromSearch,
  parseKanbanNavFromStorage,
  resolveInitialKanbanNav,
  shouldRunSilentPoll,
} from './web/components/navigation.ts';

void describe('InovaFlow navigation persistence', async () => {
  await it('prioritizes URL parameters over localStorage', () => {
    const resolved = resolveInitialKanbanNav({
      search: '?project=proj-ipb&section=backlog&issue=iss-7',
      storedRaw: JSON.stringify({
        projectId: 'proj-default',
        section: 'board',
        issueId: null,
      }),
    });

    assert.deepEqual(resolved, {
      projectId: 'proj-ipb',
      section: 'backlog',
      issueId: 'iss-7',
    });
  });

  await it('falls back to localStorage when URL has no navigation parameters', () => {
    const resolved = resolveInitialKanbanNav({
      search: '',
      storedRaw: JSON.stringify({
        projectId: 'proj-ipb',
        section: 'github',
        issueId: 'iss-9',
      }),
    });

    assert.deepEqual(resolved, {
      projectId: 'proj-ipb',
      section: 'github',
      issueId: 'iss-9',
    });
  });

  await it('handles invalid sections and corrupted JSON gracefully', () => {
    assert.deepEqual(parseKanbanNavFromSearch('?section=unknown&project=proj-1'), {
      projectId: 'proj-1',
      section: 'board',
      issueId: null,
    });
    assert.equal(parseKanbanNavFromStorage('not-json'), null);
    assert.deepEqual(
      resolveInitialKanbanNav({ search: '', storedRaw: 'not-json' }),
      DEFAULT_KANBAN_NAV,
    );
  });

  await it('serializes clean query parameters and preserves external ones', () => {
    const url = buildKanbanNavUrl({
      pathname: '/',
      search: '?ref=launcher&section=metrics',
      hash: '',
      state: { projectId: 'proj-ipb', section: 'board', issueId: 'iss-5' },
    });
    assert.equal(url, '/?ref=launcher&project=proj-ipb&issue=iss-5');

    const settingsUrl = buildKanbanNavUrl({
      pathname: '/',
      search: '?project=proj-ipb&issue=iss-5',
      hash: '',
      state: { projectId: 'proj-ipb', section: 'settings', issueId: null },
    });
    assert.equal(settingsUrl, '/?project=proj-ipb&section=settings');
  });
});

void describe('InovaFlow polling guards', async () => {
  await it('blocks polling when hidden, offline, in-flight, or within cooldown', () => {
    assert.equal(
      shouldRunSilentPoll({
        visible: false,
        online: true,
        inFlight: false,
        nowMs: 10_000,
        lastSyncAtMs: 0,
      }),
      false,
    );
    assert.equal(
      shouldRunSilentPoll({
        visible: true,
        online: false,
        inFlight: false,
        nowMs: 10_000,
        lastSyncAtMs: 0,
      }),
      false,
    );
    assert.equal(
      shouldRunSilentPoll({
        visible: true,
        online: true,
        inFlight: true,
        nowMs: 10_000,
        lastSyncAtMs: 0,
      }),
      false,
    );
    assert.equal(
      shouldRunSilentPoll({
        visible: true,
        online: true,
        inFlight: false,
        nowMs: 4_000,
        lastSyncAtMs: 2_000,
        minCooldownMs: 3_000,
      }),
      false,
    );
    assert.equal(
      shouldRunSilentPoll({
        visible: true,
        online: true,
        inFlight: false,
        nowMs: 5_500,
        lastSyncAtMs: 2_000,
        minCooldownMs: 3_000,
      }),
      true,
    );
  });
});
