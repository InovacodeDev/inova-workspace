import {
  getWebStorage,
  parseBooleanValue,
  parseEnumValue,
  parseNonEmptyString,
  persistWebState,
  readStoredJson,
  resolveInitialState,
  syncUrlParams,
  writeStoredJson,
} from '@inovamail/auth/web-state';
import type { KanbanIssueItem, KanbanProjectItem, KanbanSection } from './types.ts';

export type BoardScopeFilter = 'all' | 'active_sprint';
export type GithubKindFilter = 'all' | 'pull_request' | 'issue';
export type GithubStateFilter = 'all' | 'open' | 'merged' | 'closed';

export interface BoardFilterState {
  scope: BoardScopeFilter | '';
  mine: boolean;
  epic: string;
}

export interface FlowViewState extends Record<string, unknown> {
  project: string;
  section: KanbanSection;
  q: string;
  issue: string;
  scope: BoardScopeFilter | '';
  mine: boolean;
  epic: string;
  ghKind: GithubKindFilter;
  ghState: GithubStateFilter;
}

export const FLOW_STATE_STORAGE_KEY = 'inova-flow:view-state:v1';
export const FLOW_PROJECT_FILTERS_STORAGE_KEY = 'inova-flow:project-filters:v1';

export const FLOW_SECTIONS: readonly KanbanSection[] = [
  'board',
  'backlog',
  'github',
  'metrics',
  'settings',
];

export const FLOW_URL_KEYS = [
  'project',
  'section',
  'q',
  'issue',
  'scope',
  'mine',
  'epic',
  'ghKind',
  'ghState',
] as const;

const FLOW_DEFAULTS: FlowViewState = {
  project: '',
  section: 'board',
  q: '',
  issue: '',
  scope: '',
  mine: false,
  epic: '',
  ghKind: 'all',
  ghState: 'all',
};

export function parseFlowUrlParams(params: URLSearchParams): Partial<FlowViewState> {
  return {
    project: parseNonEmptyString(params.get('project')),
    section: parseEnumValue(params.get('section'), FLOW_SECTIONS),
    q: params.has('q') ? (params.get('q') ?? '') : undefined,
    issue: parseNonEmptyString(params.get('issue')),
    scope: parseEnumValue(params.get('scope'), ['all', 'active_sprint'] as const),
    mine: parseBooleanValue(params.get('mine')),
    epic: parseNonEmptyString(params.get('epic')),
    ghKind: parseEnumValue(params.get('ghKind'), ['all', 'pull_request', 'issue'] as const),
    ghState: parseEnumValue(params.get('ghState'), ['all', 'open', 'merged', 'closed'] as const),
  };
}

function parseFlowStored(raw: Record<string, unknown>): Partial<FlowViewState> {
  return {
    project: parseNonEmptyString(raw.project),
    section: parseEnumValue(raw.section, FLOW_SECTIONS),
    q: typeof raw.q === 'string' ? raw.q : undefined,
    issue: parseNonEmptyString(raw.issue),
    scope: parseEnumValue(raw.scope, ['all', 'active_sprint'] as const),
    mine: parseBooleanValue(raw.mine),
    epic: parseNonEmptyString(raw.epic),
    ghKind: parseEnumValue(raw.ghKind, ['all', 'pull_request', 'issue'] as const),
    ghState: parseEnumValue(raw.ghState, ['all', 'open', 'merged', 'closed'] as const),
  };
}

export function loadInitialFlowState(search?: string): {
  state: FlowViewState;
  source: 'url' | 'storage' | 'default';
} {
  const effectiveSearch = search ?? (typeof window !== 'undefined' ? window.location.search : '');
  return resolveInitialState({
    search: effectiveSearch,
    storage: getWebStorage('local'),
    fallbackStorage: getWebStorage('session'),
    storageKey: FLOW_STATE_STORAGE_KEY,
    defaults: FLOW_DEFAULTS,
    urlKeys: FLOW_URL_KEYS,
    parseUrl: parseFlowUrlParams,
    parseStored: parseFlowStored,
  });
}

export function saveFlowState(state: FlowViewState): void {
  persistWebState(FLOW_STATE_STORAGE_KEY, state);
}

export function syncFlowUrl(state: FlowViewState, mode: 'replace' | 'push' = 'replace'): void {
  syncUrlParams({
    managedKeys: FLOW_URL_KEYS,
    mode,
    applyParams: (params) => {
      if (state.project) params.set('project', state.project);
      if (state.section !== 'board') params.set('section', state.section);
      if (state.q.trim()) params.set('q', state.q);
      if (state.issue) params.set('issue', state.issue);
      if (state.section === 'board') {
        if (state.scope) params.set('scope', state.scope);
        if (state.mine) params.set('mine', '1');
        if (state.epic) params.set('epic', state.epic);
      }
      if (state.section === 'github') {
        if (state.ghKind !== 'all') params.set('ghKind', state.ghKind);
        if (state.ghState !== 'all') params.set('ghState', state.ghState);
      }
    },
  });
}

export function readProjectBoardFilters(projectId: string): BoardFilterState | null {
  if (!projectId) return null;
  const all = readStoredJson(getWebStorage('local'), FLOW_PROJECT_FILTERS_STORAGE_KEY);
  const entry = all[projectId];
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return null;
  }
  const rec = entry as Record<string, unknown>;
  return {
    scope: parseEnumValue(rec.scope, ['all', 'active_sprint'] as const) ?? '',
    mine: parseBooleanValue(rec.mine) ?? false,
    epic: parseNonEmptyString(rec.epic) ?? '',
  };
}

export function writeProjectBoardFilters(projectId: string, filters: BoardFilterState): void {
  if (!projectId) return;
  const storage = getWebStorage('local');
  const all = readStoredJson(storage, FLOW_PROJECT_FILTERS_STORAGE_KEY);
  const next = {
    ...all,
    [projectId]: filters,
  };
  writeStoredJson(storage, FLOW_PROJECT_FILTERS_STORAGE_KEY, next);
  writeStoredJson(getWebStorage('session'), FLOW_PROJECT_FILTERS_STORAGE_KEY, next);
}

export function resolveProjectByIdentifier(
  projects: readonly KanbanProjectItem[],
  identifier: string,
): KanbanProjectItem | null {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return projects[0] ?? null;
  return (
    projects.find((p) => p.id === identifier || p.key.toLowerCase() === normalized) ??
    projects[0] ??
    null
  );
}

export function resolveIssueIdByIdentifier(
  issues: readonly KanbanIssueItem[],
  identifier: string,
): string | null {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return null;
  const matched = issues.find(
    (item) => item.id === identifier || item.issueKey.toLowerCase() === normalized,
  );
  if (matched) return matched.id;
  // Allow direct UUIDs when the issue is filtered out of the active search list.
  return /^[0-9a-f-]{12,}$/i.test(identifier) || identifier.startsWith('issue-')
    ? identifier
    : null;
}

export function resolveEffectiveBoardScope(
  project: KanbanProjectItem,
  requestedScope: BoardScopeFilter | '',
): BoardScopeFilter {
  if (!project.activeSprint) {
    return 'all';
  }
  return requestedScope === 'all' ? 'all' : 'active_sprint';
}
