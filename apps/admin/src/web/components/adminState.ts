import {
  getWebStorage,
  parseEnumValue,
  persistWebState,
  resolveInitialState,
  syncUrlParams,
} from '@inovamail/auth/web-state';
import type { AccountStatus, AdminSection, AuditStatus } from './types.ts';

export type AccountStatusFilter = 'all' | AccountStatus;
export type AuditStatusFilter = 'all' | AuditStatus;

export interface AdminViewState extends Record<string, unknown> {
  section: AdminSection;
  accountsQ: string;
  accountsStatus: AccountStatusFilter;
  auditAction: string;
  auditActor: string;
  auditTarget: string;
  auditStatus: AuditStatusFilter;
}

export const ADMIN_STATE_STORAGE_KEY = 'inova-admin:view-state:v1';

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  'overview',
  'accounts',
  'mailboxes',
  'sso',
  'connectors',
  'features',
  'audit',
];

export const ACCOUNT_STATUS_FILTERS: readonly AccountStatusFilter[] = [
  'all',
  'active',
  'pending',
  'disabled',
];

export const AUDIT_STATUS_FILTERS: readonly AuditStatusFilter[] = ['all', 'success', 'failure'];

export const ADMIN_URL_KEYS = [
  'section',
  'accountsQ',
  'accountsStatus',
  'auditAction',
  'auditActor',
  'auditTarget',
  'auditStatus',
] as const;

const ADMIN_DEFAULTS: AdminViewState = {
  section: 'overview',
  accountsQ: '',
  accountsStatus: 'all',
  auditAction: '',
  auditActor: '',
  auditTarget: '',
  auditStatus: 'all',
};

export function parseAdminUrlParams(params: URLSearchParams): Partial<AdminViewState> {
  return {
    section: parseEnumValue(params.get('section'), ADMIN_SECTIONS),
    accountsQ: params.has('accountsQ') ? (params.get('accountsQ') ?? '') : undefined,
    accountsStatus: parseEnumValue(params.get('accountsStatus'), ACCOUNT_STATUS_FILTERS),
    auditAction: params.has('auditAction') ? (params.get('auditAction') ?? '') : undefined,
    auditActor: params.has('auditActor') ? (params.get('auditActor') ?? '') : undefined,
    auditTarget: params.has('auditTarget') ? (params.get('auditTarget') ?? '') : undefined,
    auditStatus: parseEnumValue(params.get('auditStatus'), AUDIT_STATUS_FILTERS),
  };
}

function parseAdminStored(raw: Record<string, unknown>): Partial<AdminViewState> {
  return {
    section: parseEnumValue(raw.section, ADMIN_SECTIONS),
    accountsQ: typeof raw.accountsQ === 'string' ? raw.accountsQ : undefined,
    accountsStatus: parseEnumValue(raw.accountsStatus, ACCOUNT_STATUS_FILTERS),
    auditAction: typeof raw.auditAction === 'string' ? raw.auditAction : undefined,
    auditActor: typeof raw.auditActor === 'string' ? raw.auditActor : undefined,
    auditTarget: typeof raw.auditTarget === 'string' ? raw.auditTarget : undefined,
    auditStatus: parseEnumValue(raw.auditStatus, AUDIT_STATUS_FILTERS),
  };
}

export function loadInitialAdminState(search?: string): {
  state: AdminViewState;
  source: 'url' | 'storage' | 'default';
} {
  const effectiveSearch = search ?? (typeof window !== 'undefined' ? window.location.search : '');
  return resolveInitialState({
    search: effectiveSearch,
    storage: getWebStorage('local'),
    fallbackStorage: getWebStorage('session'),
    storageKey: ADMIN_STATE_STORAGE_KEY,
    defaults: ADMIN_DEFAULTS,
    urlKeys: ADMIN_URL_KEYS,
    parseUrl: parseAdminUrlParams,
    parseStored: parseAdminStored,
  });
}

export function saveAdminState(state: AdminViewState): void {
  persistWebState(ADMIN_STATE_STORAGE_KEY, state);
}

export function syncAdminUrl(state: AdminViewState, mode: 'replace' | 'push' = 'replace'): void {
  syncUrlParams({
    managedKeys: ADMIN_URL_KEYS,
    mode,
    applyParams: (params) => {
      if (state.section !== 'overview') params.set('section', state.section);
      if (state.section === 'accounts') {
        if (state.accountsQ.trim()) params.set('accountsQ', state.accountsQ);
        if (state.accountsStatus !== 'all') params.set('accountsStatus', state.accountsStatus);
      } else if (state.section === 'audit') {
        if (state.auditAction.trim()) params.set('auditAction', state.auditAction);
        if (state.auditActor.trim()) params.set('auditActor', state.auditActor);
        if (state.auditTarget.trim()) params.set('auditTarget', state.auditTarget);
        if (state.auditStatus !== 'all') params.set('auditStatus', state.auditStatus);
      }
    },
  });
}
