import type { AccessIdentity, verifyAccessToken } from '@inovamail/auth';
import type { users } from '@inovamail/db';

export interface WorkerEnv extends Env {
  CF_ACCESS_AUD?: string;
  LOCAL_DEV_AUTH?: string;
  LOCAL_DEV_USER_EMAIL?: string;
  WORKSPACE_URL?: string;
  KANBAN_URL?: string;
}

export type AdminUserRecord = typeof users.$inferSelect & {
  role: 'admin';
  status: 'active';
};

export interface AppVariables {
  identity: AccessIdentity;
  adminUser: AdminUserRecord;
}

export interface HonoAppContext {
  Bindings: WorkerEnv;
  Variables: AppVariables;
}

export interface AppOptions {
  jwks?: Parameters<typeof verifyAccessToken>[0]['jwks'];
}
