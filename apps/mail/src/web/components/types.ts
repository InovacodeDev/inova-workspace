export type NavSection = 'mail' | 'calendar' | 'settings';

export type MailFolder =
  'inbox' | 'starred' | 'snoozed' | 'sent' | 'drafts' | 'archive' | 'spam' | 'trash';

export type MailCategory = 'primary' | 'updates' | 'promotions';

export type ToneKind = 'secondary' | 'primary' | 'success' | 'warning' | 'danger' | 'accent';

export type ThemePreference = 'light' | 'dark' | 'system';

export type DensityMode = 'comfortable' | 'compact';

export type CalendarViewMode = 'day' | 'week' | 'month' | 'agenda';

export type RsvpStatus = 'accepted' | 'maybe' | 'declined' | 'pending';

export interface WorkspaceUser {
  id: string;
  email: string;
  name: string;
  recoveryEmail: string | null;
  role: 'admin' | 'member';
  status: 'pending' | 'active' | 'disabled';
  hasPassword?: boolean;
}

export interface PasskeyItem {
  id: string;
  name: string;
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  aaguid: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface UserSettingsData {
  userId: string;
  theme: ThemePreference;
  density: DensityMode;
  groupConversations: boolean;
  showPreview: boolean;
  markReadOnOpen: boolean;
  loadExternalImages: boolean;
  language: string;
  timeZone: string;
  dateFormat: 'DD/MM/AAAA' | 'MM/DD/AAAA' | 'AAAA-MM-DD';
  firstDayOfWeek: 'monday' | 'sunday';
  signature: string;
  notifyDesktop: boolean;
  notifySound: boolean;
  defaultEventMinutes: number;
  defaultReminderMinutes: number;
}

export interface StorageSummary {
  usedBytes: number;
  quotaBytes: number;
  mailAttachmentBytes: number;
  fileBytes: number;
  mailCount: number;
  trashCount: number;
  spamCount: number;
}

export interface LabelItem {
  id: string;
  name: string;
  tone: ToneKind;
}

export interface ThreadSummary {
  id: string;
  subject: string;
  fromName: string;
  fromAddr: string;
  snippet: string;
  folder: 'inbox' | 'snoozed' | 'sent' | 'drafts' | 'archive' | 'spam' | 'trash';
  category: MailCategory;
  isRead: boolean;
  isStarred: boolean;
  attachmentCount: number;
  inviteEventId: string | null;
  messageCount: number;
  lastMessageAt: string;
  labels: LabelItem[];
}

export interface AttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  disposition?: 'attachment' | 'inline';
}

export interface MessageItem {
  id: string;
  fromName: string;
  fromAddr: string;
  to: string[];
  cc: string[];
  subject: string;
  bodyText: string;
  bodyHtml: string;
  hasExternalImages: boolean;
  folder: string;
  category: MailCategory;
  isRead: boolean;
  isStarred: boolean;
  internetMessageId: string | null;
  receivedAt: string;
  attachments: AttachmentItem[];
  labels: LabelItem[];
}

export interface CalendarEventAttendee {
  id: string;
  email: string;
  name: string;
  rsvpStatus: RsvpStatus;
}

export type CalendarProvider = 'local' | 'google' | 'apple' | 'samsung' | 'outlook' | 'other';

export type ExternalCalendarProvider = Exclude<CalendarProvider, 'local'>;

export type CalendarSourceType = 'local' | 'ics_url' | 'ics_file';

export type CalendarSyncStatus = 'idle' | 'ok' | 'error';

export interface CalendarEventItem {
  id: string;
  baseEventId?: string;
  calendarId: string;
  calendarName?: string;
  provider?: CalendarProvider;
  isReadOnly?: boolean;
  uid: string;
  title: string;
  description: string;
  location: string;
  meetingUrl: string;
  startsAt: string;
  endsAt: string;
  isAllDay: boolean;
  isRecurring?: boolean;
  rrule?: string | null;
  reminderMinutes: number;
  status: 'confirmed' | 'cancelled';
  myRsvp: RsvpStatus;
  attendees: CalendarEventAttendee[];
}

export interface ThreadDetailResponse {
  thread: {
    id: string;
    subject: string;
    lastMessageAt: string;
    messageCount: number;
  };
  messages: MessageItem[];
  inviteEvent: CalendarEventItem | null;
}

export interface CalendarItem {
  id: string;
  ownerId: string;
  name: string;
  tone: 'secondary' | 'primary' | 'accent' | 'success' | 'warning';
  color: string;
  visible: boolean;
  timeZone: string;
  provider?: CalendarProvider;
  sourceType?: CalendarSourceType;
  isReadOnly?: boolean;
  syncEnabled?: boolean;
  lastSyncedAt?: string | null;
  lastSyncStatus?: CalendarSyncStatus;
  lastSyncError?: string | null;
  hasSourceUrl?: boolean;
  sourceUrlMasked?: string | null;
  eventCount?: number;
}

export interface CalendarImportPreview {
  suggestedName: string;
  detectedProvider: ExternalCalendarProvider;
  timeZone: string;
  eventCount: number;
  recurringCount: number;
  warnings: string[];
  sourceUrlMasked: string | null;
  sampleEvents: Array<{
    title: string;
    startsAt: string;
    endsAt: string;
    isAllDay: boolean;
    isRecurring: boolean;
  }>;
}

export interface SearchResults {
  emails: Array<{
    id: string;
    threadId: string;
    subject: string;
    snippet: string;
    fromName: string;
    fromAddr: string;
    folder: string;
    receivedAt: string;
  }>;
  contacts: Array<{
    name: string;
    email: string;
  }>;
  events: Array<{
    id: string;
    calendarId: string;
    calendarName: string;
    calendarColor: string;
    title: string;
    location: string;
    startsAt: string;
    endsAt: string;
  }>;
}

export interface WorkspaceBootstrap {
  user: WorkspaceUser;
  settings: UserSettingsData;
  storage: StorageSummary;
  enabledFeatures?: string[];
  domain: string;
  teamDomain: string;
  localDev: boolean;
}
