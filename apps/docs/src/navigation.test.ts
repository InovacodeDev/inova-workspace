import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDocsNavUrl,
  DEFAULT_DOCS_NAV,
  parseDocsNavFromSearch,
  parseDocsNavFromStorage,
  resolveInitialDocsNav,
  shouldApplyPolledPageDetail,
  shouldRunSilentPoll,
} from './web/components/navigation.ts';

void describe('InovaAtlas navigation persistence', async () => {
  await it('prioritizes URL parameters over localStorage', () => {
    const resolved = resolveInitialDocsNav({
      search: '?section=page&space=space-ipb&page=page-42',
      storedRaw: JSON.stringify({
        section: 'starred',
        spaceId: 'space-general',
        pageId: null,
      }),
    });

    assert.deepEqual(resolved, {
      section: 'page',
      spaceId: 'space-ipb',
      pageId: 'page-42',
    });
  });

  await it('falls back to localStorage when URL has no navigation parameters', () => {
    const resolved = resolveInitialDocsNav({
      search: '',
      storedRaw: JSON.stringify({
        section: 'page',
        spaceId: 'space-ipb',
        pageId: 'page-99',
      }),
    });

    assert.deepEqual(resolved, {
      section: 'page',
      spaceId: 'space-ipb',
      pageId: 'page-99',
    });
  });

  await it('handles corrupted localStorage safely', () => {
    assert.equal(parseDocsNavFromStorage('{broken-json'), null);
    assert.deepEqual(
      resolveInitialDocsNav({ search: '', storedRaw: '{broken-json' }),
      DEFAULT_DOCS_NAV,
    );
  });

  await it('infers page section when only page parameter is provided', () => {
    assert.deepEqual(parseDocsNavFromSearch('?page=page-1'), {
      section: 'page',
      spaceId: '',
      pageId: 'page-1',
    });
  });

  await it('downgrades section=page without pageId to home', () => {
    assert.deepEqual(parseDocsNavFromSearch('?section=page&space=space-ipb'), {
      section: 'home',
      spaceId: 'space-ipb',
      pageId: null,
    });
  });

  await it('builds clean URL while preserving unrelated query parameters', () => {
    const pageUrl = buildDocsNavUrl({
      pathname: '/',
      search: '?utm=test&section=starred',
      hash: '#heading',
      state: { section: 'page', spaceId: 'space-ipb', pageId: 'page-10' },
    });
    assert.equal(pageUrl, '/?utm=test&space=space-ipb&section=page&page=page-10#heading');

    const homeUrl = buildDocsNavUrl({
      pathname: '/',
      search: '?utm=test&section=page&page=page-10&space=space-ipb',
      hash: '',
      state: { section: 'home', spaceId: 'space-ipb', pageId: null },
    });
    assert.equal(homeUrl, '/?utm=test&space=space-ipb');
  });
});

void describe('InovaAtlas polling guards', async () => {
  await it('blocks polling when hidden, offline, in-flight, or inside cooldown', () => {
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
        nowMs: 5_000,
        lastSyncAtMs: 3_500,
        minCooldownMs: 3_000,
      }),
      false,
    );
    assert.equal(
      shouldRunSilentPoll({
        visible: true,
        online: true,
        inFlight: false,
        nowMs: 7_000,
        lastSyncAtMs: 3_500,
        minCooldownMs: 3_000,
      }),
      true,
    );
  });

  await it('protects active editor from polled overwrites and detects remote updates', () => {
    assert.equal(
      shouldApplyPolledPageDetail({
        isEditing: true,
        currentPage: { id: 'p1', version: 1, updatedAt: '2026-12-07T10:00:00Z' },
        incomingPage: { id: 'p1', version: 2, updatedAt: '2026-12-07T10:01:00Z' },
        currentCommentCount: 0,
        incomingCommentCount: 1,
        currentAttachmentCount: 0,
        incomingAttachmentCount: 0,
      }),
      false,
    );
    assert.equal(
      shouldApplyPolledPageDetail({
        isEditing: false,
        currentPage: { id: 'p1', version: 1, updatedAt: '2026-12-07T10:00:00Z' },
        incomingPage: { id: 'p1', version: 1, updatedAt: '2026-12-07T10:00:00Z' },
        currentCommentCount: 2,
        incomingCommentCount: 2,
        currentAttachmentCount: 1,
        incomingAttachmentCount: 1,
      }),
      false,
    );
    assert.equal(
      shouldApplyPolledPageDetail({
        isEditing: false,
        currentPage: { id: 'p1', version: 1, updatedAt: '2026-12-07T10:00:00Z' },
        incomingPage: { id: 'p1', version: 2, updatedAt: '2026-12-07T10:01:00Z' },
        currentCommentCount: 2,
        incomingCommentCount: 2,
        currentAttachmentCount: 1,
        incomingAttachmentCount: 1,
      }),
      true,
    );
  });
});
