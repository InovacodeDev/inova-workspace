import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildUpdatedRelativeUrl,
  parseBooleanValue,
  parseEnumValue,
  parseNonEmptyString,
  readStoredJson,
  resolveInitialState,
  writeStoredJson,
  type StorageLike,
} from './webState.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

void describe('webState helpers', () => {
  const defaults = {
    project: '',
    section: 'board' as 'board' | 'backlog' | 'metrics',
    onlyMine: false,
    q: '',
  };
  const urlKeys = ['project', 'section', 'mine', 'q'] as const;

  const parseUrl = (params: URLSearchParams) => ({
    project: parseNonEmptyString(params.get('project')),
    section: parseEnumValue(params.get('section'), ['board', 'backlog', 'metrics'] as const),
    onlyMine: parseBooleanValue(params.get('mine')),
    q: params.has('q') ? (params.get('q') ?? '') : undefined,
  });

  const parseStored = (raw: Record<string, unknown>) => ({
    project: parseNonEmptyString(raw.project),
    section: parseEnumValue(raw.section, ['board', 'backlog', 'metrics'] as const),
    onlyMine: parseBooleanValue(raw.onlyMine),
    q: typeof raw.q === 'string' ? raw.q : undefined,
  });

  void it('prefers explicit URL params over stored state', () => {
    const storage = createMemoryStorage({
      'inova:test': JSON.stringify({
        project: 'INOVA',
        section: 'backlog',
        onlyMine: true,
        q: 'saved',
      }),
    });

    const resolved = resolveInitialState({
      search: '?project=MMB&section=metrics&mine=0',
      storage,
      storageKey: 'inova:test',
      defaults,
      urlKeys,
      parseUrl,
      parseStored,
    });

    assert.equal(resolved.source, 'url');
    assert.deepEqual(resolved.state, {
      project: 'MMB',
      section: 'metrics',
      onlyMine: false,
      q: '',
    });
  });

  void it('restores stored state from primary or fallback storage when URL has no app params', () => {
    const primary = createMemoryStorage();
    const fallback = createMemoryStorage({
      'inova:test': JSON.stringify({
        project: 'INOVA',
        section: 'backlog',
        onlyMine: true,
        q: 'status:in_progress',
      }),
    });

    const resolved = resolveInitialState({
      search: '?utm_source=launcher',
      storage: primary,
      fallbackStorage: fallback,
      storageKey: 'inova:test',
      defaults,
      urlKeys,
      parseUrl,
      parseStored,
    });

    assert.equal(resolved.source, 'storage');
    assert.deepEqual(resolved.state, {
      project: 'INOVA',
      section: 'backlog',
      onlyMine: true,
      q: 'status:in_progress',
    });
  });

  void it('falls back to defaults when storage has invalid JSON or invalid enum values', () => {
    const storage = createMemoryStorage({
      'inova:test': '{broken json',
    });

    const resolved = resolveInitialState({
      search: '?section=unknown',
      storage,
      storageKey: 'inova:test',
      defaults,
      urlKeys,
      parseUrl,
      parseStored,
    });

    assert.equal(resolved.source, 'default');
    assert.deepEqual(resolved.state, defaults);
  });

  void it('preserves unmanaged query params when building updated relative URLs', () => {
    const next = buildUpdatedRelativeUrl(
      { pathname: '/', search: '?utm=1&project=OLD&mine=1', hash: '#top' },
      ['project', 'section', 'mine'],
      (params) => {
        params.set('project', 'INOVA');
        params.set('section', 'backlog');
      },
    );

    assert.equal(next, '/?utm=1&project=INOVA&section=backlog#top');

    const unchanged = buildUpdatedRelativeUrl(
      { pathname: '/', search: '?utm=1&project=INOVA&section=backlog', hash: '' },
      ['project', 'section', 'mine'],
      (params) => {
        params.set('project', 'INOVA');
        params.set('section', 'backlog');
      },
    );
    assert.equal(unchanged, null);
  });

  void it('handles storage read/write safely when storage throws', () => {
    const throwingStorage: StorageLike = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
      removeItem() {
        throw new Error('blocked');
      },
    };

    assert.deepEqual(readStoredJson(throwingStorage, 'k'), {});
    assert.doesNotThrow(() => writeStoredJson(throwingStorage, 'k', { ok: true }));
  });
});
