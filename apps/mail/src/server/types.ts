import type { AccessIdentity, verifyAccessToken } from '@inovamail/auth';

export interface WorkerEnv extends Env {
  CF_ACCESS_AUD?: string;
  LOCAL_DEV_AUTH?: string;
  LOCAL_DEV_USER_EMAIL?: string;
}

export interface AppVariables {
  identity: AccessIdentity;
}

export interface HonoAppContext {
  Bindings: WorkerEnv;
  Variables: AppVariables;
}

export interface AppOptions {
  jwks?: Parameters<typeof verifyAccessToken>[0]['jwks'];
  calendarFetcher?: typeof fetch;
}
