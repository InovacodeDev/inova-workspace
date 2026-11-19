import {
  getWebStorage,
  parseBooleanValue,
  parseEnumValue,
  parseNonEmptyString,
  persistWebState,
  resolveInitialState,
  syncUrlParams,
} from '@inovamail/auth/web-state';
import type { SettingsTab } from './SettingsView.tsx';
import type { CalendarViewMode, MailCategory, MailFolder, NavSection } from './types.ts';

export interface MailWorkspaceViewState extends Record<string, unknown> {
  section: NavSection;
  q: string;
  folder: MailFolder;
  category: MailCategory;
  labelId: string;
  unread: boolean;
  attachment: boolean;
  threadId: string;
  calView: CalendarViewMode;
  calDate: string;
  settingsTab: SettingsTab;
}

export const MAIL_STATE_STORAGE_KEY = 'inova-mail:view-state:v1';

export const MAIL_SECTIONS: readonly NavSection[] = ['mail', 'calendar', 'settings'];
export const MAIL_FOLDERS: readonly MailFolder[] = [
  'inbox',
  'starred',
  'snoozed',
  'sent',
  'drafts',
  'archive',
  'spam',
  'trash',
];
export const MAIL_CATEGORIES: readonly MailCategory[] = ['primary', 'updates', 'promotions'];
export const CALENDAR_VIEW_MODES: readonly CalendarViewMode[] = ['day', 'week', 'month', 'agenda'];
export const SETTINGS_TABS: readonly SettingsTab[] = [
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
];

export const MAIL_URL_KEYS = [
  'section',
  'q',
  'folder',
  'category',
  'label',
  'unread',
  'attachment',
  'thread',
  'calView',
  'calDate',
  'tab',
] as const;

const MAIL_DEFAULTS: MailWorkspaceViewState = {
  section: 'mail',
  q: '',
  folder: 'inbox',
  category: 'primary',
  labelId: '',
  unread: false,
  attachment: false,
  threadId: '',
  calView: 'week',
  calDate: '',
  settingsTab: 'appearance',
};

function parseIsoDateParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return undefined;
  return trimmed;
}

export function parseMailUrlParams(params: URLSearchParams): Partial<MailWorkspaceViewState> {
  const calView = parseEnumValue(params.get('calView'), CALENDAR_VIEW_MODES);
  const calDate = parseIsoDateParam(params.get('calDate'));
  const settingsTab = parseEnumValue(params.get('tab'), SETTINGS_TABS);
  const explicitSection = parseEnumValue(params.get('section'), MAIL_SECTIONS);
  const inferredSection: NavSection | undefined =
    explicitSection ?? (calView || calDate ? 'calendar' : settingsTab ? 'settings' : undefined);

  return {
    section: inferredSection,
    q: params.has('q') ? (params.get('q') ?? '') : undefined,
    folder: parseEnumValue(params.get('folder'), MAIL_FOLDERS),
    category: parseEnumValue(params.get('category'), MAIL_CATEGORIES),
    labelId: parseNonEmptyString(params.get('label')),
    unread: parseBooleanValue(params.get('unread')),
    attachment: parseBooleanValue(params.get('attachment')),
    threadId: parseNonEmptyString(params.get('thread')),
    calView,
    calDate,
    settingsTab,
  };
}

function parseMailStored(raw: Record<string, unknown>): Partial<MailWorkspaceViewState> {
  return {
    section: parseEnumValue(raw.section, MAIL_SECTIONS),
    q: typeof raw.q === 'string' ? raw.q : undefined,
    folder: parseEnumValue(raw.folder, MAIL_FOLDERS),
    category: parseEnumValue(raw.category, MAIL_CATEGORIES),
    labelId: parseNonEmptyString(raw.labelId),
    unread: parseBooleanValue(raw.unread),
    attachment: parseBooleanValue(raw.attachment),
    threadId: parseNonEmptyString(raw.threadId),
    calView: parseEnumValue(raw.calView, CALENDAR_VIEW_MODES),
    calDate: parseIsoDateParam(raw.calDate),
    settingsTab: parseEnumValue(raw.settingsTab, SETTINGS_TABS),
  };
}

export function loadInitialMailState(search?: string): {
  state: MailWorkspaceViewState;
  source: 'url' | 'storage' | 'default';
} {
  const effectiveSearch = search ?? (typeof window !== 'undefined' ? window.location.search : '');
  return resolveInitialState({
    search: effectiveSearch,
    storage: getWebStorage('local'),
    fallbackStorage: getWebStorage('session'),
    storageKey: MAIL_STATE_STORAGE_KEY,
    defaults: MAIL_DEFAULTS,
    urlKeys: MAIL_URL_KEYS,
    parseUrl: parseMailUrlParams,
    parseStored: parseMailStored,
  });
}

export function saveMailState(state: MailWorkspaceViewState): void {
  persistWebState(MAIL_STATE_STORAGE_KEY, state);
}

export function syncMailUrl(
  state: MailWorkspaceViewState,
  mode: 'replace' | 'push' = 'replace',
): void {
  syncUrlParams({
    managedKeys: MAIL_URL_KEYS,
    mode,
    applyParams: (params) => {
      if (state.section !== 'mail') params.set('section', state.section);
      if (state.q.trim()) params.set('q', state.q);

      if (state.section === 'mail') {
        if (state.labelId) {
          params.set('label', state.labelId);
        } else {
          if (state.folder !== 'inbox') params.set('folder', state.folder);
          if (state.folder === 'inbox' && state.category !== 'primary') {
            params.set('category', state.category);
          }
        }
        if (state.unread) params.set('unread', '1');
        if (state.attachment) params.set('attachment', '1');
        if (state.threadId) params.set('thread', state.threadId);
      } else if (state.section === 'calendar') {
        if (state.calView !== 'week') params.set('calView', state.calView);
        if (state.calDate) params.set('calDate', state.calDate);
      } else if (state.section === 'settings') {
        if (state.settingsTab !== 'appearance') params.set('tab', state.settingsTab);
      }
    },
  });
}

export function parseLocalIsoDate(isoDate: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [yStr, mStr, dStr] = isoDate.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  const parsed = new Date(year, month - 1, day);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
