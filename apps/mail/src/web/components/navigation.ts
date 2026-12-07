import type { CalendarViewMode, MailCategory, MailFolder, NavSection } from './types';

export const MAIL_NAV_STORAGE_KEY = 'inova-mail-nav';

export type MailSettingsTab =
  | 'general'
  | 'account'
  | 'appearance'
  | 'inbox'
  | 'signatures'
  | 'notifications'
  | 'calendar'
  | 'privacy'
  | 'domains'
  | 'storage';

export interface MailNavState {
  section: NavSection;
  folder: MailFolder;
  category: MailCategory;
  labelId: string | null;
  threadId: string | null;
  calendarView: CalendarViewMode;
  calendarDate: string | null;
  settingsTab: MailSettingsTab;
}

const VALID_SECTIONS: ReadonlySet<NavSection> = new Set(['mail', 'calendar', 'settings']);
const VALID_FOLDERS: ReadonlySet<MailFolder> = new Set([
  'inbox',
  'starred',
  'snoozed',
  'sent',
  'drafts',
  'archive',
  'spam',
  'trash',
]);
const VALID_CATEGORIES: ReadonlySet<MailCategory> = new Set(['primary', 'updates', 'promotions']);
const VALID_CALENDAR_VIEWS: ReadonlySet<CalendarViewMode> = new Set([
  'day',
  'week',
  'month',
  'agenda',
]);
const VALID_SETTINGS_TABS: ReadonlySet<MailSettingsTab> = new Set([
  'general',
  'account',
  'appearance',
  'inbox',
  'signatures',
  'notifications',
  'calendar',
  'privacy',
  'domains',
  'storage',
]);

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const MAIL_NAV_QUERY_KEYS = [
  'section',
  'folder',
  'category',
  'label',
  'thread',
  'view',
  'date',
  'tab',
] as const;

export const DEFAULT_MAIL_NAV: MailNavState = {
  section: 'mail',
  folder: 'inbox',
  category: 'primary',
  labelId: null,
  threadId: null,
  calendarView: 'week',
  calendarDate: null,
  settingsTab: 'appearance',
};

export function isNavSection(value: unknown): value is NavSection {
  return typeof value === 'string' && VALID_SECTIONS.has(value as NavSection);
}

export function isMailFolder(value: unknown): value is MailFolder {
  return typeof value === 'string' && VALID_FOLDERS.has(value as MailFolder);
}

export function isMailCategory(value: unknown): value is MailCategory {
  return typeof value === 'string' && VALID_CATEGORIES.has(value as MailCategory);
}

export function isCalendarViewMode(value: unknown): value is CalendarViewMode {
  return typeof value === 'string' && VALID_CALENDAR_VIEWS.has(value as CalendarViewMode);
}

export function isMailSettingsTab(value: unknown): value is MailSettingsTab {
  return typeof value === 'string' && VALID_SETTINGS_TABS.has(value as MailSettingsTab);
}

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function formatLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalIsoDate(value: string | null): Date | null {
  if (!isValidIsoDate(value)) return null;
  const [yearStr, monthStr, dayStr] = value.split('-');
  return new Date(Number(yearStr), Number(monthStr) - 1, Number(dayStr));
}

function normalizeMailNav(candidate: Partial<MailNavState>): MailNavState {
  const section: NavSection = isNavSection(candidate.section) ? candidate.section : 'mail';
  const folder: MailFolder = isMailFolder(candidate.folder) ? candidate.folder : 'inbox';
  const category: MailCategory = isMailCategory(candidate.category)
    ? candidate.category
    : 'primary';
  const rawLabelId = typeof candidate.labelId === 'string' ? candidate.labelId.trim() : '';
  const labelId = rawLabelId.length > 0 ? rawLabelId : null;
  const rawThreadId = typeof candidate.threadId === 'string' ? candidate.threadId.trim() : '';
  const threadId = rawThreadId.length > 0 ? rawThreadId : null;
  const calendarView: CalendarViewMode = isCalendarViewMode(candidate.calendarView)
    ? candidate.calendarView
    : 'week';
  const calendarDate = isValidIsoDate(candidate.calendarDate) ? candidate.calendarDate : null;
  const settingsTab: MailSettingsTab = isMailSettingsTab(candidate.settingsTab)
    ? candidate.settingsTab
    : 'appearance';

  return {
    section,
    folder,
    category,
    labelId,
    threadId,
    calendarView,
    calendarDate,
    settingsTab,
  };
}

export function parseMailNavFromSearch(search: string): MailNavState | null {
  const params = new URLSearchParams(search);
  const hasAny = MAIL_NAV_QUERY_KEYS.some((key) => params.has(key));
  if (!hasAny) {
    return null;
  }

  let section: NavSection = 'mail';
  const rawSection = params.get('section');
  if (isNavSection(rawSection)) {
    section = rawSection;
  } else if (params.has('tab')) {
    section = 'settings';
  } else if (params.has('view') || params.has('date')) {
    section = 'calendar';
  }

  return normalizeMailNav({
    section,
    folder: params.get('folder') as MailFolder | undefined,
    category: params.get('category') as MailCategory | undefined,
    labelId: params.get('label'),
    threadId: params.get('thread'),
    calendarView: params.get('view') as CalendarViewMode | undefined,
    calendarDate: params.get('date'),
    settingsTab: params.get('tab') as MailSettingsTab | undefined,
  });
}

export function parseMailNavFromStorage(raw: string | null): MailNavState | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    return normalizeMailNav({
      section: isNavSection(record.section) ? record.section : 'mail',
      folder: isMailFolder(record.folder) ? record.folder : 'inbox',
      category: isMailCategory(record.category) ? record.category : 'primary',
      labelId: typeof record.labelId === 'string' ? record.labelId : null,
      threadId: typeof record.threadId === 'string' ? record.threadId : null,
      calendarView: isCalendarViewMode(record.calendarView) ? record.calendarView : 'week',
      calendarDate: typeof record.calendarDate === 'string' ? record.calendarDate : null,
      settingsTab: isMailSettingsTab(record.settingsTab) ? record.settingsTab : 'appearance',
    });
  } catch {
    return null;
  }
}

export function resolveInitialMailNav(options: {
  search: string;
  storedRaw: string | null;
}): MailNavState {
  return (
    parseMailNavFromSearch(options.search) ??
    parseMailNavFromStorage(options.storedRaw) ?? { ...DEFAULT_MAIL_NAV }
  );
}

export function buildMailNavUrl(options: {
  pathname: string;
  search: string;
  hash: string;
  state: MailNavState;
}): string {
  const params = new URLSearchParams(options.search);
  for (const key of MAIL_NAV_QUERY_KEYS) {
    params.delete(key);
  }

  const normalized = normalizeMailNav(options.state);

  if (normalized.section === 'calendar') {
    params.set('section', 'calendar');
    if (normalized.calendarView !== 'week') {
      params.set('view', normalized.calendarView);
    }
    if (normalized.calendarDate) {
      params.set('date', normalized.calendarDate);
    }
  } else if (normalized.section === 'settings') {
    params.set('section', 'settings');
    if (normalized.settingsTab !== 'appearance') {
      params.set('tab', normalized.settingsTab);
    }
  } else {
    if (normalized.labelId) {
      params.set('label', normalized.labelId);
    } else {
      if (normalized.folder !== 'inbox') {
        params.set('folder', normalized.folder);
      } else if (normalized.category !== 'primary') {
        params.set('category', normalized.category);
      }
    }
    if (normalized.threadId) {
      params.set('thread', normalized.threadId);
    }
  }

  const query = params.toString();
  return `${options.pathname}${query ? `?${query}` : ''}${options.hash}`;
}

export function readMailNavFromWindow(): MailNavState {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_MAIL_NAV };
  }
  let storedRaw: string | null = null;
  try {
    storedRaw = window.localStorage.getItem(MAIL_NAV_STORAGE_KEY);
  } catch {
    storedRaw = null;
  }
  return resolveInitialMailNav({
    search: window.location.search,
    storedRaw,
  });
}

export function persistMailNav(
  state: MailNavState,
  mode: 'push' | 'replace' | 'storage-only' = 'push',
): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeMailNav(state);
  try {
    window.localStorage.setItem(MAIL_NAV_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // NOTE: Ignore storage quota or private browsing errors so navigation still proceeds.
  }

  if (mode === 'storage-only') return;

  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const nextUrl = buildMailNavUrl({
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
