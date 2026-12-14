import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  recoveryEmail: text('recovery_email'),
  role: text('role', { enum: ['admin', 'member'] })
    .notNull()
    .default('member'),
  status: text('status', { enum: ['pending', 'active', 'disabled'] })
    .notNull()
    .default('active'),
  passwordHash: text('password_hash'),
  activatedAt: integer('activated_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const activationTokens = sqliteTable(
  'activation_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    usedAt: integer('used_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('activation_tokens_user_idx').on(table.userId)],
);

export const passkeys = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull().default('Chave de acesso'),
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    deviceType: text('device_type', { enum: ['singleDevice', 'multiDevice'] })
      .notNull()
      .default('multiDevice'),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull().default(false),
    transportsJson: text('transports_json').notNull().default('[]'),
    aaguid: text('aaguid').notNull().default(''),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('passkeys_user_idx').on(table.userId)],
);

export const authChallenges = sqliteTable('auth_challenges', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ['webauthn_reg', 'webauthn_auth'] }).notNull(),
  challenge: text('challenge').notNull(),
  expectedUv: text('expected_uv', { enum: ['preferred', 'required'] })
    .notNull()
    .default('preferred'),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});

export const ssoSessions = sqliteTable(
  'sso_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('sso_sessions_user_idx').on(table.userId)],
);

export const oidcSigningKeys = sqliteTable('oidc_signing_keys', {
  kid: text('kid').primaryKey(),
  alg: text('alg').notNull().default('RS256'),
  publicJwkJson: text('public_jwk_json').notNull(),
  privateJwkJson: text('private_jwk_json').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const oidcClients = sqliteTable('oidc_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  clientSecretHash: text('client_secret_hash').notNull(),
  redirectUrisJson: text('redirect_uris_json').notNull(),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const oidcAuthCodes = sqliteTable('oidc_auth_codes', {
  codeHash: text('code_hash').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => oidcClients.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  scope: text('scope').notNull().default('openid email profile'),
  nonce: text('nonce'),
  codeChallenge: text('code_challenge'),
  codeChallengeMethod: text('code_challenge_method'),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  usedAt: integer('used_at', { mode: 'timestamp_ms' }),
});

export const oidcAccessTokens = sqliteTable('oidc_access_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  clientId: text('client_id')
    .notNull()
    .references(() => oidcClients.id, { onDelete: 'cascade' }),
  scope: text('scope').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});

export const userSettings = sqliteTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: text('theme', { enum: ['light', 'dark', 'system'] })
    .notNull()
    .default('system'),
  density: text('density', { enum: ['comfortable', 'compact'] })
    .notNull()
    .default('comfortable'),
  groupConversations: integer('group_conversations', { mode: 'boolean' }).notNull().default(true),
  showPreview: integer('show_preview', { mode: 'boolean' }).notNull().default(true),
  markReadOnOpen: integer('mark_read_on_open', { mode: 'boolean' }).notNull().default(false),
  loadExternalImages: integer('load_external_images', { mode: 'boolean' }).notNull().default(false),
  language: text('language').notNull().default('Português (Brasil)'),
  timeZone: text('time_zone').notNull().default('America/Sao_Paulo'),
  dateFormat: text('date_format', { enum: ['DD/MM/AAAA', 'MM/DD/AAAA', 'AAAA-MM-DD'] })
    .notNull()
    .default('DD/MM/AAAA'),
  firstDayOfWeek: text('first_day_of_week', { enum: ['monday', 'sunday'] })
    .notNull()
    .default('monday'),
  signature: text('signature').notNull().default(''),
  notifyDesktop: integer('notify_desktop', { mode: 'boolean' }).notNull().default(true),
  notifySound: integer('notify_sound', { mode: 'boolean' }).notNull().default(false),
  defaultEventMinutes: integer('default_event_minutes').notNull().default(30),
  defaultReminderMinutes: integer('default_reminder_minutes').notNull().default(10),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const mailboxes = sqliteTable('mailboxes', {
  id: text('id').primaryKey(),
  address: text('address').notNull().unique(),
  displayName: text('display_name').notNull(),
  type: text('type', { enum: ['personal', 'shared'] })
    .notNull()
    .default('personal'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const mailboxMembers = sqliteTable(
  'mailbox_members',
  {
    id: text('id').primaryKey(),
    mailboxId: text('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    permission: text('permission', { enum: ['owner', 'editor', 'viewer'] })
      .notNull()
      .default('owner'),
  },
  (table) => [
    uniqueIndex('mailbox_members_unique_idx').on(table.mailboxId, table.userId),
    index('mailbox_members_user_idx').on(table.userId),
  ],
);

export const threads = sqliteTable(
  'threads',
  {
    id: text('id').primaryKey(),
    mailboxId: text('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    subject: text('subject').notNull(),
    lastMessageAt: integer('last_message_at', { mode: 'timestamp_ms' }).notNull(),
    messageCount: integer('message_count').notNull().default(1),
  },
  (table) => [index('threads_mailbox_last_idx').on(table.mailboxId, table.lastMessageAt)],
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    threadId: text('thread_id')
      .notNull()
      .references(() => threads.id, { onDelete: 'cascade' }),
    mailboxId: text('mailbox_id')
      .notNull()
      .references(() => mailboxes.id, { onDelete: 'cascade' }),
    internetMessageId: text('internet_message_id'),
    inReplyTo: text('in_reply_to'),
    fromName: text('from_name').notNull().default(''),
    fromAddr: text('from_addr').notNull(),
    toJson: text('to_json').notNull(),
    ccJson: text('cc_json').notNull().default('[]'),
    subject: text('subject').notNull(),
    snippet: text('snippet').notNull().default(''),
    bodyText: text('body_text').notNull().default(''),
    bodyHtml: text('body_html').notNull().default(''),
    rawR2Key: text('raw_r2_key').notNull(),
    folder: text('folder', {
      enum: ['inbox', 'snoozed', 'sent', 'drafts', 'archive', 'spam', 'trash'],
    })
      .notNull()
      .default('inbox'),
    category: text('category', { enum: ['primary', 'updates', 'promotions'] })
      .notNull()
      .default('primary'),
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    isStarred: integer('is_starred', { mode: 'boolean' }).notNull().default(false),
    snoozedUntil: integer('snoozed_until', { mode: 'timestamp_ms' }),
    inviteEventId: text('invite_event_id'),
    receivedAt: integer('received_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index('messages_mailbox_folder_idx').on(table.mailboxId, table.folder, table.receivedAt),
    index('messages_internet_id_idx').on(table.internetMessageId),
  ],
);

export const attachments = sqliteTable(
  'attachments',
  {
    id: text('id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    r2Key: text('r2_key').notNull(),
    contentId: text('content_id'),
    disposition: text('disposition', { enum: ['attachment', 'inline'] })
      .notNull()
      .default('attachment'),
  },
  (table) => [index('attachments_message_idx').on(table.messageId)],
);

export const labels = sqliteTable(
  'labels',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tone: text('tone', {
      enum: ['secondary', 'primary', 'success', 'warning', 'danger', 'accent'],
    })
      .notNull()
      .default('secondary'),
  },
  (table) => [uniqueIndex('labels_user_name_idx').on(table.userId, table.name)],
);

export const messageLabels = sqliteTable(
  'message_labels',
  {
    id: text('id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    labelId: text('label_id')
      .notNull()
      .references(() => labels.id, { onDelete: 'cascade' }),
  },
  (table) => [uniqueIndex('message_labels_unique_idx').on(table.messageId, table.labelId)],
);

export const folders = sqliteTable(
  'folders',
  {
    id: text('id').primaryKey(),
    parentId: text('parent_id').references((): AnySQLiteColumn => folders.id, {
      onDelete: 'cascade',
    }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('folders_owner_parent_idx').on(table.ownerId, table.parentId)],
);

export const files = sqliteTable(
  'files',
  {
    id: text('id').primaryKey(),
    folderId: text('folder_id').references(() => folders.id, { onDelete: 'set null' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    r2Key: text('r2_key').notNull().unique(),
    trashedAt: integer('trashed_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('files_owner_folder_idx').on(table.ownerId, table.folderId)],
);

export const filePermissions = sqliteTable(
  'file_permissions',
  {
    id: text('id').primaryKey(),
    resourceType: text('resource_type', { enum: ['file', 'folder'] }).notNull(),
    resourceId: text('resource_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['viewer', 'editor'] })
      .notNull()
      .default('viewer'),
  },
  (table) => [
    uniqueIndex('file_permissions_unique_idx').on(
      table.resourceType,
      table.resourceId,
      table.userId,
    ),
  ],
);

export const shareLinks = sqliteTable('share_links', {
  id: text('id').primaryKey(),
  fileId: text('file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
});

export const calendars = sqliteTable(
  'calendars',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tone: text('tone', { enum: ['secondary', 'primary', 'accent', 'success', 'warning'] })
      .notNull()
      .default('secondary'),
    color: text('color').notNull().default('#0B5BDB'),
    visible: integer('visible', { mode: 'boolean' }).notNull().default(true),
    timeZone: text('time_zone').notNull().default('America/Sao_Paulo'),
    provider: text('provider', {
      enum: ['local', 'google', 'apple', 'samsung', 'outlook', 'other'],
    })
      .notNull()
      .default('local'),
    sourceType: text('source_type', { enum: ['local', 'ics_url', 'ics_file'] })
      .notNull()
      .default('local'),
    sourceUrl: text('source_url'),
    isReadOnly: integer('is_read_only', { mode: 'boolean' }).notNull().default(false),
    syncEnabled: integer('sync_enabled', { mode: 'boolean' }).notNull().default(false),
    lastSyncedAt: integer('last_synced_at', { mode: 'timestamp_ms' }),
    lastSyncStatus: text('last_sync_status', { enum: ['idle', 'ok', 'error'] })
      .notNull()
      .default('idle'),
    lastSyncError: text('last_sync_error'),
    etag: text('etag'),
  },
  (table) => [
    index('calendars_owner_sync_idx').on(table.ownerId, table.sourceType, table.syncEnabled),
  ],
);

export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    calendarId: text('calendar_id')
      .notNull()
      .references(() => calendars.id, { onDelete: 'cascade' }),
    uid: text('uid').notNull().unique(),
    externalUid: text('external_uid'),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    location: text('location').notNull().default(''),
    meetingUrl: text('meeting_url').notNull().default(''),
    startsAt: integer('starts_at', { mode: 'timestamp_ms' }).notNull(),
    endsAt: integer('ends_at', { mode: 'timestamp_ms' }).notNull(),
    isAllDay: integer('is_all_day', { mode: 'boolean' }).notNull().default(false),
    reminderMinutes: integer('reminder_minutes').notNull().default(10),
    rrule: text('rrule'),
    exdatesJson: text('exdates_json').notNull().default('[]'),
    status: text('status', { enum: ['confirmed', 'cancelled'] })
      .notNull()
      .default('confirmed'),
    myRsvp: text('my_rsvp', { enum: ['accepted', 'maybe', 'declined', 'pending'] })
      .notNull()
      .default('accepted'),
  },
  (table) => [
    index('events_calendar_range_idx').on(table.calendarId, table.startsAt, table.endsAt),
    index('events_calendar_ext_uid_idx').on(table.calendarId, table.externalUid),
  ],
);

export const eventAttendees = sqliteTable(
  'event_attendees',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    name: text('name').notNull().default(''),
    rsvpStatus: text('rsvp_status', { enum: ['pending', 'accepted', 'declined', 'maybe'] })
      .notNull()
      .default('pending'),
  },
  (table) => [uniqueIndex('event_attendees_unique_idx').on(table.eventId, table.email)],
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    status: text('status', { enum: ['success', 'failure'] })
      .notNull()
      .default('success'),
    metadataJson: text('metadata_json').notNull().default('{}'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index('audit_logs_created_idx').on(table.createdAt),
    index('audit_logs_actor_idx').on(table.actorUserId, table.createdAt),
    index('audit_logs_action_idx').on(table.action, table.createdAt),
  ],
);

export const appFeatures = sqliteTable('app_features', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  enabledGlobally: integer('enabled_globally', { mode: 'boolean' }).notNull().default(true),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const userAppAccess = sqliteTable(
  'user_app_access',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    featureKey: text('feature_key')
      .notNull()
      .references(() => appFeatures.key, { onDelete: 'cascade' }),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    grantedBy: text('granted_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('user_app_access_unique_idx').on(table.userId, table.featureKey),
    index('user_app_access_user_idx').on(table.userId),
  ],
);

export const docSpaces = sqliteTable('doc_spaces', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  icon: text('icon').notNull().default('BookOpen'),
  tone: text('tone', { enum: ['primary', 'secondary', 'accent', 'success', 'warning'] })
    .notNull()
    .default('primary'),
  visibility: text('visibility', { enum: ['workspace', 'restricted'] })
    .notNull()
    .default('workspace'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const docSpaceMembers = sqliteTable(
  'doc_space_members',
  {
    id: text('id').primaryKey(),
    spaceId: text('space_id')
      .notNull()
      .references(() => docSpaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['admin', 'editor', 'viewer'] })
      .notNull()
      .default('editor'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('doc_space_members_unique_idx').on(table.spaceId, table.userId),
    index('doc_space_members_user_idx').on(table.userId),
  ],
);

export const docPages = sqliteTable(
  'doc_pages',
  {
    id: text('id').primaryKey(),
    spaceId: text('space_id')
      .notNull()
      .references(() => docSpaces.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => docPages.id, {
      onDelete: 'set null',
    }),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    icon: text('icon').notNull().default('FileText'),
    coverTone: text('cover_tone', {
      enum: ['none', 'primary', 'secondary', 'accent', 'success', 'warning'],
    })
      .notNull()
      .default('none'),
    contentMarkdown: text('content_markdown').notNull().default(''),
    excerpt: text('excerpt').notNull().default(''),
    status: text('status', { enum: ['draft', 'published', 'archived'] })
      .notNull()
      .default('published'),
    labelsJson: text('labels_json').notNull().default('[]'),
    position: integer('position').notNull().default(0),
    version: integer('version').notNull().default(1),
    isLocked: integer('is_locked', { mode: 'boolean' }).notNull().default(false),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }),
    trashedAt: integer('trashed_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index('doc_pages_space_parent_idx').on(table.spaceId, table.parentId, table.position),
    index('doc_pages_space_status_idx').on(table.spaceId, table.status),
  ],
);

export const docPageRevisions = sqliteTable(
  'doc_page_revisions',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => docPages.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    contentMarkdown: text('content_markdown').notNull(),
    changeSummary: text('change_summary').notNull().default(''),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [uniqueIndex('doc_page_revisions_page_version_idx').on(table.pageId, table.version)],
);

export const docPageComments = sqliteTable(
  'doc_page_comments',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => docPages.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    anchorText: text('anchor_text').notNull().default(''),
    body: text('body').notNull(),
    resolved: integer('resolved', { mode: 'boolean' }).notNull().default(false),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('doc_page_comments_page_idx').on(table.pageId, table.createdAt)],
);

export const docPageStars = sqliteTable(
  'doc_page_stars',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => docPages.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [uniqueIndex('doc_page_stars_unique_idx').on(table.pageId, table.userId)],
);

export const docPageAttachments = sqliteTable(
  'doc_page_attachments',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => docPages.id, { onDelete: 'cascade' }),
    uploadedBy: text('uploaded_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    r2Key: text('r2_key').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('doc_page_attachments_page_idx').on(table.pageId)],
);

export const kanbanProjects = sqliteTable('kanban_projects', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  icon: text('icon').notNull().default('Kanban'),
  tone: text('tone', { enum: ['primary', 'secondary', 'accent', 'success', 'warning'] })
    .notNull()
    .default('primary'),
  boardType: text('board_type', { enum: ['scrum', 'kanban'] })
    .notNull()
    .default('scrum'),
  issueCounter: integer('issue_counter').notNull().default(0),
  leadUserId: text('lead_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const kanbanProjectMembers = sqliteTable(
  'kanban_project_members',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => kanbanProjects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['lead', 'member', 'viewer'] })
      .notNull()
      .default('member'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('kanban_project_members_unique_idx').on(table.projectId, table.userId),
    index('kanban_project_members_user_idx').on(table.userId),
  ],
);

export const kanbanColumns = sqliteTable(
  'kanban_columns',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => kanbanProjects.id, { onDelete: 'cascade' }),
    statusKey: text('status_key', {
      enum: ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'],
    }).notNull(),
    name: text('name').notNull(),
    tone: text('tone', {
      enum: ['secondary', 'primary', 'accent', 'warning', 'success', 'danger'],
    })
      .notNull()
      .default('secondary'),
    wipLimit: integer('wip_limit'),
    position: integer('position').notNull().default(0),
  },
  (table) => [
    uniqueIndex('kanban_columns_project_status_idx').on(table.projectId, table.statusKey),
    index('kanban_columns_project_pos_idx').on(table.projectId, table.position),
  ],
);

export const kanbanSprints = sqliteTable(
  'kanban_sprints',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => kanbanProjects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    goal: text('goal').notNull().default(''),
    status: text('status', { enum: ['planned', 'active', 'completed'] })
      .notNull()
      .default('planned'),
    startsAt: integer('starts_at', { mode: 'timestamp_ms' }),
    endsAt: integer('ends_at', { mode: 'timestamp_ms' }),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('kanban_sprints_project_status_idx').on(table.projectId, table.status)],
);

export const kanbanIssues = sqliteTable(
  'kanban_issues',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => kanbanProjects.id, { onDelete: 'cascade' }),
    sprintId: text('sprint_id').references(() => kanbanSprints.id, { onDelete: 'set null' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => kanbanIssues.id, {
      onDelete: 'set null',
    }),
    issueNumber: integer('issue_number').notNull(),
    issueKey: text('issue_key').notNull().unique(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    type: text('type', { enum: ['epic', 'story', 'task', 'bug', 'subtask'] })
      .notNull()
      .default('task'),
    status: text('status', {
      enum: ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'],
    })
      .notNull()
      .default('todo'),
    priority: text('priority', { enum: ['lowest', 'low', 'medium', 'high', 'critical'] })
      .notNull()
      .default('medium'),
    storyPoints: integer('story_points'),
    assigneeId: text('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    reporterId: text('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    labelsJson: text('labels_json').notNull().default('[]'),
    dueDate: integer('due_date', { mode: 'timestamp_ms' }),
    position: integer('position').notNull().default(0),
    resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('kanban_issues_project_num_idx').on(table.projectId, table.issueNumber),
    index('kanban_issues_project_status_idx').on(table.projectId, table.status, table.position),
    index('kanban_issues_sprint_idx').on(table.sprintId),
    index('kanban_issues_assignee_idx').on(table.assigneeId),
  ],
);

export const kanbanIssueComments = sqliteTable(
  'kanban_issue_comments',
  {
    id: text('id').primaryKey(),
    issueId: text('issue_id')
      .notNull()
      .references(() => kanbanIssues.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('kanban_issue_comments_issue_idx').on(table.issueId, table.createdAt)],
);

export const kanbanIssueActivities = sqliteTable(
  'kanban_issue_activities',
  {
    id: text('id').primaryKey(),
    issueId: text('issue_id')
      .notNull()
      .references(() => kanbanIssues.id, { onDelete: 'cascade' }),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    field: text('field').notNull(),
    fromValue: text('from_value'),
    toValue: text('to_value'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('kanban_issue_activities_issue_idx').on(table.issueId, table.createdAt)],
);

export const aiConnectors = sqliteTable(
  'ai_connectors',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    provider: text('provider', {
      enum: ['mcp', 'claude', 'openai', 'cursor', 'antigravity', 'custom'],
    })
      .notNull()
      .default('mcp'),
    mode: text('mode', { enum: ['global', 'user'] })
      .notNull()
      .default('global'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    scopesJson: text('scopes_json').notNull().default('["kanban:read","kanban:write"]'),
    projectIdsJson: text('project_ids_json').notNull().default('[]'),
    status: text('status', { enum: ['active', 'revoked'] })
      .notNull()
      .default('active'),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index('ai_connectors_user_idx').on(table.userId),
    index('ai_connectors_status_idx').on(table.status),
  ],
);

export const githubConnections = sqliteTable('github_connections', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ownerLogin: text('owner_login').notNull(),
  apiBaseUrl: text('api_base_url').notNull().default('https://api.github.com'),
  accessToken: text('access_token').notNull(),
  tokenMask: text('token_mask').notNull(),
  webhookSecret: text('webhook_secret'),
  status: text('status', { enum: ['active', 'disabled'] })
    .notNull()
    .default('active'),
  lastSyncedAt: integer('last_synced_at', { mode: 'timestamp_ms' }),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const githubProjectRepos = sqliteTable(
  'github_project_repos',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => kanbanProjects.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id').references(() => githubConnections.id, {
      onDelete: 'set null',
    }),
    repoFullName: text('repo_full_name').notNull(),
    repoUrl: text('repo_url').notNull(),
    defaultBranch: text('default_branch').notNull().default('main'),
    autoLinkByKey: integer('auto_link_by_key', { mode: 'boolean' }).notNull().default(true),
    autoMoveStatus: integer('auto_move_status', { mode: 'boolean' }).notNull().default(true),
    lastSyncedAt: integer('last_synced_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('github_project_repos_unique_idx').on(table.projectId, table.repoFullName),
    index('github_project_repos_project_idx').on(table.projectId),
  ],
);

export const githubIssueLinks = sqliteTable(
  'github_issue_links',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => kanbanProjects.id, { onDelete: 'cascade' }),
    issueId: text('issue_id').references(() => kanbanIssues.id, { onDelete: 'set null' }),
    repoFullName: text('repo_full_name').notNull(),
    kind: text('kind', { enum: ['issue', 'pull_request'] }).notNull(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    htmlUrl: text('html_url').notNull(),
    state: text('state', { enum: ['open', 'closed', 'merged'] })
      .notNull()
      .default('open'),
    authorLogin: text('author_login').notNull().default(''),
    branchName: text('branch_name'),
    syncedAt: integer('synced_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('github_issue_links_repo_num_idx').on(
      table.projectId,
      table.repoFullName,
      table.kind,
      table.number,
    ),
    index('github_issue_links_issue_idx').on(table.issueId),
    index('github_issue_links_project_idx').on(table.projectId, table.updatedAt),
  ],
);
