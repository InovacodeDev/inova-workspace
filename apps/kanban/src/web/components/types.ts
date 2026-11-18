export type ThemePreference = 'light' | 'dark' | 'system';

export type ToneKind = 'primary' | 'secondary' | 'accent' | 'success' | 'warning' | 'danger';

export type ProjectTone = 'primary' | 'secondary' | 'accent' | 'success' | 'warning';

export type BoardType = 'scrum' | 'kanban';

export type ProjectRole = 'lead' | 'member' | 'viewer';

export type IssueStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'cancelled';

export type IssuePriority = 'lowest' | 'low' | 'medium' | 'high' | 'critical';

export type IssueType = 'epic' | 'story' | 'task' | 'bug' | 'subtask';

export type SprintStatus = 'planned' | 'active' | 'completed';

export type KanbanSection = 'board' | 'backlog' | 'list' | 'github' | 'metrics' | 'settings';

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

export interface KanbanMeResponse {
  user: UserSummary;
  enabledFeatures: string[];
  domain: string;
  teamDomain: string;
  appUrl: string;
  localDev: boolean;
  ecosystemUrls: {
    mail: string;
    docs: string;
    admin: string;
  };
}

export interface KanbanColumnItem {
  id: string;
  projectId: string;
  statusKey: IssueStatus;
  name: string;
  tone: ToneKind;
  wipLimit: number | null;
  position: number;
}

export interface KanbanSprintSummary {
  id: string;
  name: string;
  goal: string;
  status: SprintStatus;
  startsAt: string | null;
  endsAt: string | null;
}

export interface KanbanSprintItem extends KanbanSprintSummary {
  projectId: string;
  completedAt: string | null;
  createdAt: string;
  issueCount: number;
  doneCount: number;
  totalPoints: number;
  donePoints: number;
}

export interface KanbanProjectMemberItem {
  id: string;
  userId: string;
  role: ProjectRole;
  email: string;
  name: string;
  createdAt: string;
}

export interface KanbanProjectItem {
  id: string;
  key: string;
  name: string;
  description: string;
  icon: string;
  tone: ProjectTone;
  boardType: BoardType;
  issueCounter: number;
  leadUserId: string;
  canEdit: boolean;
  canAdmin: boolean;
  issueCount: number;
  openIssueCount: number;
  columns: KanbanColumnItem[];
  activeSprint: KanbanSprintSummary | null;
  members: KanbanProjectMemberItem[];
  createdAt: string;
  updatedAt: string;
}

export interface IssueParentSummary {
  id: string;
  issueKey: string;
  title: string;
  type: IssueType;
}

export interface KanbanIssueItem {
  id: string;
  projectId: string;
  sprintId: string | null;
  parentId: string | null;
  parent: IssueParentSummary | null;
  issueNumber: number;
  issueKey: string;
  title: string;
  description: string;
  type: IssueType;
  status: IssueStatus;
  priority: IssuePriority;
  storyPoints: number | null;
  assigneeId: string | null;
  assignee: UserSummary | null;
  reporterId: string;
  reporter: UserSummary | null;
  labels: string[];
  dueDate: string | null;
  position: number;
  subtaskCount: number;
  commentCount: number;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KanbanIssueCommentItem {
  id: string;
  issueId: string;
  authorId: string;
  author: UserSummary | null;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface KanbanIssueActivityItem {
  id: string;
  issueId: string;
  actorId: string;
  actor: UserSummary | null;
  field: string;
  fromValue: string | null;
  toValue: string | null;
  createdAt: string;
}

export interface GithubRepoItem {
  id: string;
  projectId: string;
  connectionId: string | null;
  repoFullName: string;
  repoUrl: string;
  defaultBranch: string;
  autoLinkByKey: boolean;
  autoMoveStatus: boolean;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface GithubConnectionSummary {
  id: string;
  name: string;
  ownerLogin: string;
  status: 'active' | 'disabled';
}

export interface GithubLinkItem {
  id: string;
  projectId: string;
  issueId: string | null;
  linkedIssue?: {
    id: string;
    issueKey: string;
    title: string;
    status: IssueStatus;
    type: IssueType;
    priority: IssuePriority;
  } | null;
  repoFullName: string;
  kind: 'issue' | 'pull_request';
  number: number;
  title: string;
  htmlUrl: string;
  state: 'open' | 'closed' | 'merged';
  authorLogin: string;
  branchName: string | null;
  syncedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectGithubData {
  repos: GithubRepoItem[];
  connections: GithubConnectionSummary[];
  items: GithubLinkItem[];
}

export interface KanbanIssueDetailResponse {
  issue: KanbanIssueItem;
  canEdit: boolean;
  canAdmin: boolean;
  subtasks: KanbanIssueItem[];
  comments: KanbanIssueCommentItem[];
  activities: KanbanIssueActivityItem[];
  githubLinks?: GithubLinkItem[];
}

export interface KanbanMetricsResponse {
  totals: {
    issues: number;
    openIssues: number;
    doneIssues: number;
    totalPoints: number;
    donePoints: number;
  };
  byStatus: Record<IssueStatus, number>;
  byPriority: Record<IssuePriority, number>;
  byType: Record<IssueType, number>;
  workload: Array<{
    userId: string;
    name: string;
    email: string;
    openCount: number;
    doneCount: number;
    points: number;
  }>;
  activeSprint: {
    id: string;
    name: string;
    totalIssues: number;
    doneIssues: number;
    totalPoints: number;
    donePoints: number;
  } | null;
}
