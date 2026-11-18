export type ThemePreference = 'light' | 'dark' | 'system';

export type ToneKind = 'primary' | 'secondary' | 'accent' | 'success' | 'warning' | 'danger';

export type SpaceTone = 'primary' | 'secondary' | 'accent' | 'success' | 'warning';

export type CoverTone = 'none' | 'primary' | 'secondary' | 'accent' | 'success' | 'warning';

export type SpaceVisibility = 'workspace' | 'restricted';

export type SpaceRole = 'admin' | 'editor' | 'viewer';

export type PageStatus = 'draft' | 'published' | 'archived';

export type DocsSection = 'home' | 'page' | 'starred' | 'drafts' | 'templates' | 'trash';

export interface ToastInput {
  text: string;
  tone?: 'default' | 'error';
}

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  status: 'pending' | 'active' | 'disabled';
}

export interface DocsMeResponse {
  user: UserSummary;
  enabledFeatures: string[];
  domain: string;
  teamDomain: string;
  appUrl: string;
  localDev: boolean;
  ecosystemUrls: {
    mail: string;
    kanban: string;
    admin: string;
  };
}

export interface DocSpaceItem {
  id: string;
  key: string;
  name: string;
  description: string;
  icon: string;
  tone: SpaceTone;
  visibility: SpaceVisibility;
  createdBy: string;
  pageCount: number;
  memberCount: number;
  canEdit: boolean;
  canAdmin: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DocSpaceMemberItem {
  id: string;
  userId: string;
  role: SpaceRole;
  email: string;
  name: string;
  createdAt: string;
}

export interface DocPageItem {
  id: string;
  spaceId: string;
  parentId: string | null;
  slug: string;
  title: string;
  icon: string;
  coverTone: CoverTone;
  contentMarkdown: string;
  excerpt: string;
  status: PageStatus;
  labels: string[];
  position: number;
  version: number;
  isLocked: boolean;
  starred: boolean;
  createdBy: string;
  updatedBy: string;
  author: UserSummary | null;
  updater: UserSummary | null;
  publishedAt: string | null;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocRevisionItem {
  id: string;
  pageId: string;
  version: number;
  title: string;
  contentMarkdown: string;
  changeSummary: string;
  authorId: string;
  author: UserSummary | null;
  createdAt: string;
}

export interface DocCommentItem {
  id: string;
  pageId: string;
  authorId: string;
  author: UserSummary | null;
  anchorText: string;
  body: string;
  resolved: boolean;
  resolvedBy: string | null;
  resolver: UserSummary | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocAttachmentItem {
  id: string;
  pageId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  uploader: UserSummary | null;
  createdAt: string;
}

export interface DocBreadcrumbItem {
  id: string;
  title: string;
  icon: string;
}

export interface DocPageDetailResponse {
  page: DocPageItem;
  space: {
    id: string;
    key: string;
    name: string;
    tone: SpaceTone;
  };
  breadcrumbs: DocBreadcrumbItem[];
  canEdit: boolean;
  canAdmin: boolean;
  canManageLock: boolean;
  revisions: DocRevisionItem[];
  comments: DocCommentItem[];
  attachments: DocAttachmentItem[];
}

export interface DocTemplateItem {
  key: string;
  name: string;
  category: string;
  description: string;
  icon: string;
  defaultTitle: string;
  labels: string[];
  contentMarkdown: string;
}

export interface DocOverviewCard {
  id: string;
  spaceId: string;
  spaceKey: string;
  spaceName: string;
  spaceTone: SpaceTone;
  title: string;
  icon: string;
  excerpt: string;
  status: PageStatus;
  labels: string[];
  version: number;
  starred: boolean;
  updater: UserSummary | null;
  trashedAt: string | null;
  updatedAt: string;
}

export interface DocsOverviewResponse {
  stats: {
    spaces: number;
    publishedPages: number;
    drafts: number;
    starred: number;
  };
  starredPages: DocOverviewCard[];
  recentPages: DocOverviewCard[];
  draftPages: DocOverviewCard[];
  trashedPages: DocOverviewCard[];
}

export interface DocSearchResultItem {
  id: string;
  spaceId: string;
  spaceKey: string;
  spaceName: string;
  title: string;
  icon: string;
  excerpt: string;
  status: PageStatus;
  labels: string[];
  version: number;
  updatedAt: string;
}
