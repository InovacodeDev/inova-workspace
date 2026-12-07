import type { AdminSection } from './types';

export const ADMIN_NAV_STORAGE_KEY = 'inova-admin-nav';

export interface AdminNavState {
  section: AdminSection;
}

const VALID_SECTIONS: ReadonlySet<AdminSection> = new Set([
  'overview',
  'accounts',
  'mailboxes',
  'sso',
  'connectors',
  'features',
  'audit',
]);

export const DEFAULT_ADMIN_NAV: AdminNavState = {
  section: 'overview',
};

export function isAdminSection(value: unknown): value is AdminSection {
  return typeof value === 'string' && VALID_SECTIONS.has(value as AdminSection);
}

export function parseAdminNavFromSearch(search: string): AdminNavState | null {
  const params = new URLSearchParams(search);
  if (!params.has('section')) {
    return null;
  }
  const raw = params.get('section');
  return { section: isAdminSection(raw) ? raw : 'overview' };
}

export function parseAdminNavFromStorage(raw: string | null): AdminNavState | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    return {
      section: isAdminSection(record.section) ? record.section : 'overview',
    };
  } catch {
    return null;
  }
}

export function resolveInitialAdminNav(options: {
  search: string;
  storedRaw: string | null;
}): AdminNavState {
  return (
    parseAdminNavFromSearch(options.search) ??
    parseAdminNavFromStorage(options.storedRaw) ?? { ...DEFAULT_ADMIN_NAV }
  );
}

export function buildAdminNavUrl(options: {
  pathname: string;
  search: string;
  hash: string;
  state: AdminNavState;
}): string {
  const params = new URLSearchParams(options.search);
  params.delete('section');
  if (options.state.section !== 'overview') {
    params.set('section', options.state.section);
  }
  const query = params.toString();
  return `${options.pathname}${query ? `?${query}` : ''}${options.hash}`;
}

export function readAdminNavFromWindow(): AdminNavState {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_ADMIN_NAV };
  }
  let storedRaw: string | null = null;
  try {
    storedRaw = window.localStorage.getItem(ADMIN_NAV_STORAGE_KEY);
  } catch {
    storedRaw = null;
  }
  return resolveInitialAdminNav({
    search: window.location.search,
    storedRaw,
  });
}

export function persistAdminNav(
  state: AdminNavState,
  mode: 'push' | 'replace' | 'storage-only' = 'push',
): void {
  if (typeof window === 'undefined') return;
  const normalized: AdminNavState = {
    section: isAdminSection(state.section) ? state.section : 'overview',
  };
  try {
    window.localStorage.setItem(ADMIN_NAV_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // NOTE: Ignore storage quota or private browsing errors so navigation still proceeds.
  }

  if (mode === 'storage-only') return;

  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const nextUrl = buildAdminNavUrl({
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
