export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface UrlParts {
  pathname: string;
  search: string;
  hash: string;
}

interface BrowserWindowLike {
  localStorage: StorageLike;
  sessionStorage: StorageLike;
  location: UrlParts;
  history: {
    pushState(data: unknown, unused: string, url?: string | null): void;
    replaceState(data: unknown, unused: string, url?: string | null): void;
  };
}

function getBrowserWindow(): BrowserWindowLike | null {
  const candidate = (globalThis as { window?: BrowserWindowLike }).window;
  return candidate ?? null;
}

/**
 * Safely returns `localStorage` or `sessionStorage` in browser environments,
 * returning `null` in SSR/Node or when storage access is blocked.
 */
export function getWebStorage(kind: 'local' | 'session'): StorageLike | null {
  const win = getBrowserWindow();
  if (!win) {
    return null;
  }
  try {
    return kind === 'local' ? win.localStorage : win.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Reads and parses a JSON plain-object record from storage without throwing.
 */
export function readStoredJson(storage: StorageLike | null, key: string): Record<string, unknown> {
  if (!storage) {
    return {};
  }
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Serializes and saves a JSON record to storage, ignoring quota or security errors.
 */
export function writeStoredJson(
  storage: StorageLike | null,
  key: string,
  value: Record<string, unknown>,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}

/**
 * Persists a JSON record to `localStorage` and mirrors it to `sessionStorage` when available.
 */
export function persistWebState(key: string, value: Record<string, unknown>): void {
  writeStoredJson(getWebStorage('local'), key, value);
  writeStoredJson(getWebStorage('session'), key, value);
}

/**
 * Parses an allowed string union value from a raw query/storage string.
 */
export function parseEnumValue<T extends string>(
  raw: unknown,
  allowed: readonly T[],
): T | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : undefined;
}

/**
 * Parses a boolean from query param (`1`, `true`, `0`, `false`) or stored JSON boolean.
 */
export function parseBooleanValue(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw !== 'string') {
    return undefined;
  }
  if (raw === '1' || raw === 'true') {
    return true;
  }
  if (raw === '0' || raw === 'false') {
    return false;
  }
  return undefined;
}

/**
 * Parses a non-empty string value from query param or stored JSON.
 */
export function parseNonEmptyString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Strips `undefined` keys so partial objects never overwrite defaults with `undefined`.
 */
function compactDefined<T extends Record<string, unknown>>(obj: Partial<T>): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      (result as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}

export interface ResolveInitialStateOptions<T extends Record<string, unknown>> {
  search: string;
  storage: StorageLike | null;
  fallbackStorage?: StorageLike | null;
  storageKey: string;
  defaults: T;
  urlKeys: readonly string[];
  parseUrl: (params: URLSearchParams) => Partial<T>;
  parseStored: (raw: Record<string, unknown>) => Partial<T>;
}

export interface ResolvedInitialState<T> {
  state: T;
  source: 'url' | 'storage' | 'default';
}

/**
 * Resolves initial UI state with precedence: explicit URL params > Web Storage > defaults.
 */
export function resolveInitialState<T extends Record<string, unknown>>(
  options: ResolveInitialStateOptions<T>,
): ResolvedInitialState<T> {
  const params = new URLSearchParams(options.search);
  const hasExplicitUrlParam = options.urlKeys.some((key) => params.has(key));

  if (hasExplicitUrlParam) {
    const urlPatch = compactDefined(options.parseUrl(params));
    if (Object.keys(urlPatch).length > 0) {
      return {
        state: { ...options.defaults, ...urlPatch },
        source: 'url',
      };
    }
  }

  const primaryRaw = readStoredJson(options.storage, options.storageKey);
  const primaryPatch = compactDefined(options.parseStored(primaryRaw));
  if (Object.keys(primaryPatch).length > 0) {
    return {
      state: { ...options.defaults, ...primaryPatch },
      source: 'storage',
    };
  }

  if (options.fallbackStorage) {
    const fallbackRaw = readStoredJson(options.fallbackStorage, options.storageKey);
    const fallbackPatch = compactDefined(options.parseStored(fallbackRaw));
    if (Object.keys(fallbackPatch).length > 0) {
      return {
        state: { ...options.defaults, ...fallbackPatch },
        source: 'storage',
      };
    }
  }

  return {
    state: { ...options.defaults },
    source: 'default',
  };
}

/**
 * Computes the updated relative URL after replacing `managedKeys` while preserving unmanaged query params.
 * Returns `null` if the URL would not change.
 */
export function buildUpdatedRelativeUrl(
  parts: UrlParts,
  managedKeys: readonly string[],
  applyParams: (params: URLSearchParams) => void,
): string | null {
  const nextParams = new URLSearchParams(parts.search);
  for (const key of managedKeys) {
    nextParams.delete(key);
  }
  applyParams(nextParams);

  const currentSearch = new URLSearchParams(parts.search).toString();
  const nextSearch = nextParams.toString();
  if (currentSearch === nextSearch) {
    return null;
  }

  const searchSuffix = nextSearch.length > 0 ? `?${nextSearch}` : '';
  return `${parts.pathname}${searchSuffix}${parts.hash}`;
}

/**
 * Synchronizes managed query parameters to `window.history` without reloading the page.
 */
export function syncUrlParams(options: {
  managedKeys: readonly string[];
  applyParams: (params: URLSearchParams) => void;
  mode?: 'replace' | 'push';
}): void {
  const win = getBrowserWindow();
  if (!win) {
    return;
  }
  const nextUrl = buildUpdatedRelativeUrl(
    {
      pathname: win.location.pathname,
      search: win.location.search,
      hash: win.location.hash,
    },
    options.managedKeys,
    options.applyParams,
  );
  if (nextUrl === null) {
    return;
  }
  const mode = options.mode ?? 'replace';
  if (mode === 'push') {
    win.history.pushState(null, '', nextUrl);
  } else {
    win.history.replaceState(null, '', nextUrl);
  }
}
