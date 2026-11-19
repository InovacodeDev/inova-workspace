import {
  getWebStorage,
  parseEnumValue,
  parseNonEmptyString,
  persistWebState,
  readStoredJson,
  resolveInitialState,
  syncUrlParams,
  writeStoredJson,
} from '@inovamail/auth/web-state';
import type { DocSpaceItem, DocsSection } from './types.ts';

export interface AtlasViewState extends Record<string, unknown> {
  section: DocsSection;
  space: string;
  page: string;
  q: string;
}

export const ATLAS_STATE_STORAGE_KEY = 'inova-atlas:view-state:v1';
export const ATLAS_TREE_STORAGE_KEY = 'inova-atlas:expanded-nodes:v1';

export const ATLAS_SECTIONS: readonly DocsSection[] = [
  'home',
  'page',
  'starred',
  'drafts',
  'templates',
  'trash',
];

export const ATLAS_URL_KEYS = ['section', 'space', 'page', 'q'] as const;

const ATLAS_DEFAULTS: AtlasViewState = {
  section: 'home',
  space: '',
  page: '',
  q: '',
};

export function parseAtlasUrlParams(params: URLSearchParams): Partial<AtlasViewState> {
  const page = parseNonEmptyString(params.get('page'));
  const explicitSection = parseEnumValue(params.get('section'), ATLAS_SECTIONS);
  return {
    section: explicitSection ?? (page ? 'page' : undefined),
    space: parseNonEmptyString(params.get('space')),
    page,
    q: params.has('q') ? (params.get('q') ?? '') : undefined,
  };
}

function parseAtlasStored(raw: Record<string, unknown>): Partial<AtlasViewState> {
  return {
    section: parseEnumValue(raw.section, ATLAS_SECTIONS),
    space: parseNonEmptyString(raw.space),
    page: parseNonEmptyString(raw.page),
    q: typeof raw.q === 'string' ? raw.q : undefined,
  };
}

export function loadInitialAtlasState(search?: string): {
  state: AtlasViewState;
  source: 'url' | 'storage' | 'default';
} {
  const effectiveSearch = search ?? (typeof window !== 'undefined' ? window.location.search : '');
  return resolveInitialState({
    search: effectiveSearch,
    storage: getWebStorage('local'),
    fallbackStorage: getWebStorage('session'),
    storageKey: ATLAS_STATE_STORAGE_KEY,
    defaults: ATLAS_DEFAULTS,
    urlKeys: ATLAS_URL_KEYS,
    parseUrl: parseAtlasUrlParams,
    parseStored: parseAtlasStored,
  });
}

export function saveAtlasState(state: AtlasViewState): void {
  persistWebState(ATLAS_STATE_STORAGE_KEY, state);
}

export function syncAtlasUrl(state: AtlasViewState, mode: 'replace' | 'push' = 'replace'): void {
  syncUrlParams({
    managedKeys: ATLAS_URL_KEYS,
    mode,
    applyParams: (params) => {
      if (state.space) params.set('space', state.space);
      if (state.section !== 'home') params.set('section', state.section);
      if (state.section === 'page' && state.page) {
        params.set('page', state.page);
      }
      if (state.q.trim()) params.set('q', state.q);
    },
  });
}

export function loadAtlasExpandedNodes(): Record<string, boolean> {
  const raw = readStoredJson(getWebStorage('local'), ATLAS_TREE_STORAGE_KEY);
  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}

export function saveAtlasExpandedNodes(nodes: Record<string, boolean>): void {
  writeStoredJson(getWebStorage('local'), ATLAS_TREE_STORAGE_KEY, nodes);
}

export function resolveSpaceByIdentifier(
  spaces: readonly DocSpaceItem[],
  identifier: string,
): DocSpaceItem | null {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return spaces[0] ?? null;
  return (
    spaces.find((item) => item.id === identifier || item.key.toLowerCase() === normalized) ??
    spaces[0] ??
    null
  );
}
