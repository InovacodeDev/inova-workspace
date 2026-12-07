import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAdminNavUrl,
  DEFAULT_ADMIN_NAV,
  parseAdminNavFromSearch,
  parseAdminNavFromStorage,
  resolveInitialAdminNav,
} from './web/components/navigation.ts';

void describe('InovaAdmin navigation persistence', async () => {
  await it('prioritizes URL parameters over localStorage', () => {
    const resolved = resolveInitialAdminNav({
      search: '?section=connectors',
      storedRaw: JSON.stringify({ section: 'audit' }),
    });
    assert.deepEqual(resolved, { section: 'connectors' });
  });

  await it('falls back to localStorage when URL has no section parameter', () => {
    const resolved = resolveInitialAdminNav({
      search: '',
      storedRaw: JSON.stringify({ section: 'accounts' }),
    });
    assert.deepEqual(resolved, { section: 'accounts' });
  });

  await it('falls back to overview for invalid section or corrupted storage', () => {
    assert.deepEqual(parseAdminNavFromSearch('?section=invalid'), { section: 'overview' });
    assert.equal(parseAdminNavFromStorage('invalid-json'), null);
    assert.deepEqual(
      resolveInitialAdminNav({ search: '', storedRaw: 'invalid-json' }),
      DEFAULT_ADMIN_NAV,
    );
  });

  await it('builds clean URL while preserving unrelated query parameters', () => {
    assert.equal(
      buildAdminNavUrl({
        pathname: '/',
        search: '?utm=menu',
        hash: '',
        state: { section: 'features' },
      }),
      '/?utm=menu&section=features',
    );
    assert.equal(
      buildAdminNavUrl({
        pathname: '/',
        search: '?utm=menu&section=features',
        hash: '',
        state: { section: 'overview' },
      }),
      '/?utm=menu',
    );
  });
});
