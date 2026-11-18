import type { AccessIdentity, verifyAccessToken } from '@inovamail/auth';
import type { AiConnectorMode, AiConnectorScope, users } from '@inovamail/db';

export interface WorkerEnv extends Env {
  CF_ACCESS_AUD?: string;
  LOCAL_DEV_AUTH?: string;
  LOCAL_DEV_USER_EMAIL?: string;
  MAIL_URL?: string;
  DOCS_URL?: string;
  ADMIN_URL?: string;
}

export type UserRecord = typeof users.$inferSelect;

export type IssueStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'cancelled';

export type IssuePriority = 'lowest' | 'low' | 'medium' | 'high' | 'critical';

export type IssueType = 'epic' | 'story' | 'task' | 'bug' | 'subtask';

export type ProjectRole = 'lead' | 'member' | 'viewer';

export interface AiConnectorContext {
  id: string;
  name: string;
  mode: AiConnectorMode;
  scopes: AiConnectorScope[];
  projectIds: string[];
}

export interface AppVariables {
  identity: AccessIdentity;
  currentUser: UserRecord;
  enabledFeatures: string[];
  aiConnector?: AiConnectorContext | null;
}

export interface HonoAppContext {
  Bindings: WorkerEnv;
  Variables: AppVariables;
}

export interface AppOptions {
  jwks?: Parameters<typeof verifyAccessToken>[0]['jwks'];
}
