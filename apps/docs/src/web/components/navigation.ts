import type { DocsSection } from './types';

export const DOCS_NAV_STORAGE_KEY = 'inova-atlas-nav';
export const DOCS_POLL_INTERVAL_MS = 10_000;
export const DOCS_POLL_MIN_COOLDOWN_MS = 3_000;

export interface DocsNavState {
  section: DocsSection;
  spaceId: string;
  pageId: string | null;
}

export interface PollGuardInput {
  visible: boolean;
  online: boolean;
  inFlight: boolean;
  nowMs: number;
  lastSyncAtMs: number;
  minCooldownMs?: number;
}

export interface PolledPageComparison {
  isEditing: boolean;
  currentPage: { id: string; version: number; updatedAt: string } | null;
  incomingPage: { id: string; version: number; updatedAt: string };
  currentCommentCount: number;
  incomingCommentCount: number;
  currentAttachmentCount: number;
  incomingAttachmentCount: number;
}

const VALID_SECTIONS: ReadonlySet<DocsSection> = new Set([
  'home',
  'page',
  'starred',
  'drafts',
  'templates',
  'trash',
]);

export const DEFAULT_DOCS_NAV: DocsNavState = {
  section: 'home',
  spaceId: '',
  pageId: null,
};

export function isDocsSection(value: unknown): value is DocsSection {
  return typeof value === 'string' && VALID_SECTIONS.has(value as DocsSection);
}

function normalizeDocsNav(candidate: Partial<DocsNavState>): DocsNavState {
  const spaceId = typeof candidate.spaceId === 'string' ? candidate.spaceId.trim() : '';
  const rawPageId = typeof candidate.pageId === 'string' ? candidate.pageId.trim() : '';
  const pageId = rawPageId.length > 0 ? rawPageId : null;
  const rawSection = isDocsSection(candidate.section) ? candidate.section : null;

  if (rawSection === 'page') {
    if (!pageId) {
      return { section: 'home', spaceId, pageId: null };
    }
    return { section: 'page', spaceId, pageId };
  }

  if (rawSection) {
    return { section: rawSection, spaceId, pageId: null };
  }

  if (pageId) {
    return { section: 'page', spaceId, pageId };
  }

  return { section: 'home', spaceId, pageId: null };
}

export function parseDocsNavFromSearch(search: string): DocsNavState | null {
  const params = new URLSearchParams(search);
  const hasSection = params.has('section');
  const hasSpace = params.has('space');
  const hasPage = params.has('page');

  if (!hasSection && !hasSpace && !hasPage) {
    return null;
  }

  return normalizeDocsNav({
    section: params.get('section') as DocsSection | undefined,
    spaceId: params.get('space') ?? '',
    pageId: params.get('page'),
  });
}

export function parseDocsNavFromStorage(raw: string | null): DocsNavState | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    return normalizeDocsNav({
      section: isDocsSection(record.section) ? record.section : undefined,
      spaceId: typeof record.spaceId === 'string' ? record.spaceId : '',
      pageId: typeof record.pageId === 'string' ? record.pageId : null,
    });
  } catch {
    return null;
  }
}

export function resolveInitialDocsNav(options: {
  search: string;
  storedRaw: string | null;
}): DocsNavState {
  return (
    parseDocsNavFromSearch(options.search) ??
    parseDocsNavFromStorage(options.storedRaw) ?? { ...DEFAULT_DOCS_NAV }
  );
}

export function buildDocsNavUrl(options: {
  pathname: string;
  search: string;
  hash: string;
  state: DocsNavState;
}): string {
  const params = new URLSearchParams(options.search);
  params.delete('section');
  params.delete('space');
  params.delete('page');

  const normalized = normalizeDocsNav(options.state);
  if (normalized.spaceId) {
    params.set('space', normalized.spaceId);
  }
  if (normalized.section === 'page' && normalized.pageId) {
    params.set('section', 'page');
    params.set('page', normalized.pageId);
  } else if (normalized.section !== 'home') {
    params.set('section', normalized.section);
  }

  const query = params.toString();
  return `${options.pathname}${query ? `?${query}` : ''}${options.hash}`;
}

export function readDocsNavFromWindow(): DocsNavState {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_DOCS_NAV };
  }
  let storedRaw: string | null = null;
  try {
    storedRaw = window.localStorage.getItem(DOCS_NAV_STORAGE_KEY);
  } catch {
    storedRaw = null;
  }
  return resolveInitialDocsNav({
    search: window.location.search,
    storedRaw,
  });
}

export function persistDocsNav(
  state: DocsNavState,
  mode: 'push' | 'replace' | 'storage-only' = 'push',
): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeDocsNav(state);
  try {
    window.localStorage.setItem(DOCS_NAV_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // NOTE: Ignore storage quota or private browsing errors so navigation still proceeds.
  }

  if (mode === 'storage-only') return;

  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const nextUrl = buildDocsNavUrl({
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
  const cooldown = input.minCooldownMs ?? DOCS_POLL_MIN_COOLDOWN_MS;
  if (input.lastSyncAtMs > 0 && input.nowMs - input.lastSyncAtMs < cooldown) {
    return false;
  }
  return true;
}

export function shouldApplyPolledPageDetail(input: PolledPageComparison): boolean {
  if (input.isEditing) {
    return false;
  }
  if (!input.currentPage || input.currentPage.id !== input.incomingPage.id) {
    return true;
  }
  return (
    input.currentPage.version !== input.incomingPage.version ||
    input.currentPage.updatedAt !== input.incomingPage.updatedAt ||
    input.currentCommentCount !== input.incomingCommentCount ||
    input.currentAttachmentCount !== input.incomingAttachmentCount
  );
}
