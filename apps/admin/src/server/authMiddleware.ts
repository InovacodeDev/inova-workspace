import { eq } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import {
  AccessAuthError,
  AdminAuthError,
  assertAdminUser,
  extractAccessToken,
  verifyAccessToken,
} from '@inovamail/auth';
import type { AccessIdentity } from '@inovamail/auth';
import { createDb, recordAuditLog, users } from '@inovamail/db';
import type { AppOptions, HonoAppContext, WorkerEnv } from './types.ts';

export function isLocalDevRequest(env: WorkerEnv, requestUrl: string): boolean {
  const host = new URL(requestUrl).hostname;
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return !env.CF_ACCESS_AUD && env.LOCAL_DEV_AUTH === 'true' && isLocalHost;
}

export function getRequestAuditContext(headers: Headers): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  const cfIp = headers.get('cf-connecting-ip')?.trim() || null;
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
  return {
    ipAddress: cfIp ?? forwarded,
    userAgent: headers.get('user-agent'),
  };
}

export function serializeAdminAccount(
  user: typeof users.$inferSelect,
  extras: { passkeyCount?: number; activeSessionCount?: number } = {},
) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    recoveryEmail: user.recoveryEmail,
    role: user.role,
    status: user.status,
    hasPassword: Boolean(user.passwordHash),
    passkeyCount: extras.passkeyCount ?? 0,
    activeSessionCount: extras.activeSessionCount ?? 0,
    activatedAt: user.activatedAt ? user.activatedAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
  };
}

export function resolveWorkspaceOrigin(env: WorkerEnv): string {
  if (env.WORKSPACE_URL && env.WORKSPACE_URL.trim().length > 0) {
    return env.WORKSPACE_URL.trim().replace(/\/+$/, '');
  }
  return `https://mail.${env.ALLOWED_EMAIL_DOMAIN}`;
}

export function createAdminAuthMiddleware(
  options: AppOptions = {},
): MiddlewareHandler<HonoAppContext> {
  return async (c, next) => {
    if (c.req.path === '/api/v1/health') {
      await next();
      return;
    }

    let identity: AccessIdentity;
    if (isLocalDevRequest(c.env, c.req.url)) {
      const localEmail = (c.env.LOCAL_DEV_USER_EMAIL ?? `admin@${c.env.ALLOWED_EMAIL_DOMAIN}`)
        .trim()
        .toLowerCase();
      identity = { email: localEmail, subject: 'local-dev' };
    } else {
      const audience = c.env.CF_ACCESS_AUD;
      if (!audience) {
        return c.json({ error: 'CF_ACCESS_AUD is not configured' }, 500);
      }

      const token = extractAccessToken(c.req.raw.headers);
      if (!token) {
        return c.json({ error: 'Missing Cloudflare Access token' }, 401);
      }

      try {
        identity = await verifyAccessToken({
          token,
          teamDomain: c.env.CF_TEAM_DOMAIN,
          audience,
          allowedDomain: c.env.ALLOWED_EMAIL_DOMAIN,
          jwks: options.jwks,
        });
      } catch (error: unknown) {
        if (error instanceof AccessAuthError) {
          const status = error.code === 'domain_not_allowed' ? 403 : 401;
          const db = createDb(c.env.DB);
          await recordAuditLog(db, {
            action: 'admin.auth.denied',
            targetType: 'admin_api',
            targetId: c.req.path,
            status: 'failure',
            metadata: {
              reason: error.code,
              method: c.req.method,
              path: c.req.path,
              httpStatus: status,
            },
            ...getRequestAuditContext(c.req.raw.headers),
          });
          return c.json({ error: error.message, code: error.code }, status);
        }
        throw error;
      }
    }

    const db = createDb(c.env.DB);
    const normalizedEmail = identity.email.trim().toLowerCase();
    const user = await db.select().from(users).where(eq(users.email, normalizedEmail)).get();

    try {
      assertAdminUser(user);
    } catch (error: unknown) {
      if (error instanceof AdminAuthError) {
        const reason = !user
          ? 'user_not_provisioned'
          : user.role !== 'admin'
            ? 'role_not_admin'
            : 'account_not_active';
        await recordAuditLog(db, {
          actorUserId: user?.id ?? null,
          actorEmail: normalizedEmail,
          action: 'admin.auth.denied',
          targetType: 'admin_api',
          targetId: c.req.path,
          status: 'failure',
          metadata: {
            reason,
            method: c.req.method,
            path: c.req.path,
            httpStatus: error.status,
          },
          ...getRequestAuditContext(c.req.raw.headers),
        });
        return c.json({ error: error.message }, error.status);
      }
      throw error;
    }

    c.set('identity', identity);
    c.set('adminUser', user);
    await next();
  };
}
