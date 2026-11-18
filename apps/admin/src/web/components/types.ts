export type AdminSection = 'overview' | 'accounts' | 'mailboxes' | 'sso' | 'features' | 'audit';

export type ToneKind = 'secondary' | 'primary' | 'success' | 'warning' | 'danger' | 'accent';

export type ThemePreference = 'light' | 'dark' | 'system';

export type AccountRole = 'admin' | 'member';

export type AccountStatus = 'pending' | 'active' | 'disabled';

export type MailboxPermission = 'owner' | 'editor' | 'viewer';

export type AuditStatus = 'success' | 'failure';

export interface AdminAccountItem {
  id: string;
  email: string;
  name: string;
  recoveryEmail: string | null;
  role: AccountRole;
  status: AccountStatus;
  hasPassword: boolean;
  passkeyCount: number;
  activeSessionCount: number;
  activatedAt: string | null;
  createdAt: string;
}

export interface AdminMeResponse {
  user: AdminAccountItem;
  domain: string;
  teamDomain: string;
  appUrl: string;
  localDev: boolean;
  enabledFeatures?: string[];
}

export interface OverviewStorageUser {
  userId: string;
  email: string;
  name: string;
  mailBodyBytes: number;
  attachmentBytes: number;
  driveBytes: number;
  totalBytes: number;
}

export interface OverviewResponse {
  accounts: {
    total: number;
    active: number;
    pending: number;
    disabled: number;
    admins: number;
  };
  security: {
    activeSessions: number;
    totalPasskeys: number;
    oidcClients: number;
  };
  mailboxes: {
    personal: number;
    shared: number;
  };
  storage: {
    totalBytes: number;
    d1MailBodyBytes: number;
    r2AttachmentBytes: number;
    r2DriveBytes: number;
    byUser: OverviewStorageUser[];
  };
  traffic: {
    messagesLast7Days: number;
    messagesLast30Days: number;
    sentLast7Days: number;
    sentLast30Days: number;
    totalMessages: number;
    totalEvents: number;
    eventsLast30Days: number;
  };
}

export interface AccountPasskeyItem {
  id: string;
  name: string;
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface AccountSessionItem {
  id: string;
  expiresAt: string;
  createdAt: string;
}

export interface EffectiveFeatureItem {
  key: string;
  name: string;
  description: string;
  enabledGlobally: boolean;
  userOverride: boolean | null;
  enabled: boolean;
  updatedAt: string;
}

export interface AccountDetailResponse {
  account: AdminAccountItem;
  passkeys: AccountPasskeyItem[];
  activeSessions: AccountSessionItem[];
  features: EffectiveFeatureItem[];
}

export interface SharedMailboxMember {
  id: string;
  userId: string;
  email: string;
  name: string;
  permission: MailboxPermission;
}

export interface SharedMailboxItem {
  id: string;
  address: string;
  displayName: string;
  type: 'shared' | 'personal';
  createdAt: string;
  members: SharedMailboxMember[];
}

export interface OidcClientItem {
  id: string;
  name: string;
  redirectUris: string[];
  createdBy: string;
  createdAt: string;
}

export interface OidcSigningKeyItem {
  kid: string;
  alg: string;
  createdAt: string;
}

export interface OidcDiscoveryInfo {
  issuer: string;
  configurationUrl: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  jwksUri: string;
}

export interface OidcClientsResponse {
  clients: OidcClientItem[];
  signingKeys: OidcSigningKeyItem[];
  discovery: OidcDiscoveryInfo;
}

export interface AppFeatureItem {
  key: string;
  name: string;
  description: string;
  enabledGlobally: boolean;
  updatedAt: string;
}

export interface FeatureOverrideItem {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  featureKey: string;
  enabled: boolean;
  grantedBy: string | null;
  updatedAt: string;
}

export interface FeaturesCatalogResponse {
  features: AppFeatureItem[];
  overrides: FeatureOverrideItem[];
}

export interface AuditLogItem {
  id: string;
  actorUserId: string | null;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  status: AuditStatus;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface AuditLogsResponse {
  logs: AuditLogItem[];
  nextBefore: string | null;
}

export interface ToastInput {
  text: string;
  tone?: 'default' | 'error';
}
