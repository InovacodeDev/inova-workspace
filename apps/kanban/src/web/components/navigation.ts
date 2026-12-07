import type { KanbanSection } from './types';

export const KANBAN_NAV_STORAGE_KEY = 'inova-flow-nav';
export const KANBAN_POLL_INTERVAL_MS = 10_000;
export const KANBAN_POLL_MIN_COOLDOWN_MS = 3_000;

export interface KanbanNavState {
  projectId: string;
  section: KanbanSection;
  issueId: string | null;
}

export interface PollGuardInput {
  visible: boolean;
  online: boolean;
  inFlight: boolean;
  nowMs: number;
  lastSyncAtMs: number;
  minCooldownMs?: number;
}

const VALID_SECTIONS: ReadonlySet<KanbanSection> = new Set([
  'board',
  'backlog',
  'github',
  'metrics',
  'settings',
]);

export const DEFAULT_KANBAN_NAV: KanbanNavState = {
  projectId: '',
  section: 'board',
  issueId: null,
};

export function isKanbanSection(value: unknown): value is KanbanSection {
  return typeof value === 'string' && VALID_SECTIONS.has(value as KanbanSection);
}

function normalizeKanbanNav(candidate: Partial<KanbanNavState>): KanbanNavState {
  const projectId = typeof candidate.projectId === 'string' ? candidate.projectId.trim() : '';
  const section: KanbanSection = isKanbanSection(candidate.section) ? candidate.section : 'board';
  const rawIssueId = typeof candidate.issueId === 'string' ? candidate.issueId.trim() : '';
  const issueId = rawIssueId.length > 0 ? rawIssueId : null;
  return { projectId, section, issueId };
}

export function parseKanbanNavFromSearch(search: string): KanbanNavState | null {
  const params = new URLSearchParams(search);
  const hasProject = params.has('project');
  const hasSection = params.has('section');
  const hasIssue = params.has('issue');

  if (!hasProject && !hasSection && !hasIssue) {
    return null;
  }

  return normalizeKanbanNav({
    projectId: params.get('project') ?? '',
    section: params.get('section') as KanbanSection | undefined,
    issueId: params.get('issue'),
  });
}

export function parseKanbanNavFromStorage(raw: string | null): KanbanNavState | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    return normalizeKanbanNav({
      projectId: typeof record.projectId === 'string' ? record.projectId : '',
      section: isKanbanSection(record.section) ? record.section : 'board',
      issueId: typeof record.issueId === 'string' ? record.issueId : null,
    });
  } catch {
    return null;
  }
}

export function resolveInitialKanbanNav(options: {
  search: string;
  storedRaw: string | null;
}): KanbanNavState {
  return (
    parseKanbanNavFromSearch(options.search) ??
    parseKanbanNavFromStorage(options.storedRaw) ?? { ...DEFAULT_KANBAN_NAV }
  );
}

export function buildKanbanNavUrl(options: {
  pathname: string;
  search: string;
  hash: string;
  state: KanbanNavState;
}): string {
  const params = new URLSearchParams(options.search);
  params.delete('project');
  params.delete('section');
  params.delete('issue');

  const normalized = normalizeKanbanNav(options.state);
  if (normalized.projectId) {
    params.set('project', normalized.projectId);
  }
  if (normalized.section !== 'board') {
    params.set('section', normalized.section);
  }
  if (normalized.issueId) {
    params.set('issue', normalized.issueId);
  }

  const query = params.toString();
  return `${options.pathname}${query ? `?${query}` : ''}${options.hash}`;
}

export function readKanbanNavFromWindow(): KanbanNavState {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_KANBAN_NAV };
  }
  let storedRaw: string | null = null;
  try {
    storedRaw = window.localStorage.getItem(KANBAN_NAV_STORAGE_KEY);
  } catch {
    storedRaw = null;
  }
  return resolveInitialKanbanNav({
    search: window.location.search,
    storedRaw,
  });
}

export function persistKanbanNav(
  state: KanbanNavState,
  mode: 'push' | 'replace' | 'storage-only' = 'push',
): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeKanbanNav(state);
  try {
    window.localStorage.setItem(KANBAN_NAV_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // NOTE: Ignore storage quota or private browsing errors so navigation still proceeds.
  }

  if (mode === 'storage-only') return;

  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const nextUrl = buildKanbanNavUrl({
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
    state: normalized,
  });

  if (nextUrl === currentUrl) return;
  if (mode === 'replace') {
    window.history.replaceState(null, '', nextUrl);
  } else {
    window.history.pushState(null, '', nextUrl);
  }
}

export function shouldRunSilentPoll(input: PollGuardInput): boolean {
  if (!input.visible || !input.online || input.inFlight) {
    return false;
  }
  const cooldown = input.minCooldownMs ?? KANBAN_POLL_MIN_COOLDOWN_MS;
  if (input.lastSyncAtMs > 0 && input.nowMs - input.lastSyncAtMs < cooldown) {
    return false;
  }
  return true;
}
