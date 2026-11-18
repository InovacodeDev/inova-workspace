import { eq } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { AccessAuthError, extractAccessToken, verifyAccessToken } from '@inovamail/auth';
import type { AccessIdentity } from '@inovamail/auth';
import {
  authenticateAiConnectorToken,
  calendars,
  createDb,
  extractAiConnectorToken,
  hasConnectorScope,
  listEffectiveFeaturesForUser,
  recordAuditLog,
  userSettings,
  users,
} from '@inovamail/db';
import type { AppOptions, HonoAppContext, UserRecord, WorkerEnv } from './types.ts';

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

function deriveDisplayName(email: string): string {
  const localPart = email.split('@')[0] ?? 'usuario';
  return (
    localPart
      .split(/[._-]/)
      .filter(Boolean)
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join(' ') || localPart
  );
}

export async function ensureKanbanProvisionedUser(
  env: WorkerEnv,
  identity: AccessIdentity,
): Promise<UserRecord> {
  const db = createDb(env.DB);
  const normalizedEmail = identity.email.trim().toLowerCase();
  const existing = await db.select().from(users).where(eq(users.email, normalizedEmail)).get();
  if (existing) {
    if (existing.status === 'disabled') {
      return existing;
    }
    const existingSettings = await db
      .select({ userId: userSettings.userId })
      .from(userSettings)
      .where(eq(userSettings.userId, existing.id))
      .get();
    if (!existingSettings) {
      await db.insert(userSettings).values({ userId: existing.id });
    }
    const existingCal = await db
      .select({ id: calendars.id })
      .from(calendars)
      .where(eq(calendars.ownerId, existing.id))
      .limit(1)
      .all();
    if (existingCal.length === 0) {
      await db.insert(calendars).values({
        id: crypto.randomUUID(),
        ownerId: existing.id,
        name: 'Agenda principal',
        tone: 'secondary',
        color: '#0B5BDB',
        visible: true,
      });
    }
    return existing;
  }

  const userId = crypto.randomUUID();
  const mailboxId = crypto.randomUUID();
  const calendarId = crypto.randomUUID();
  const displayName = deriveDisplayName(normalizedEmail);
  const nowMs = Date.now();

  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO users (id, email, name, role, status, created_at) VALUES (?, ?, ?, CASE WHEN EXISTS (SELECT 1 FROM users) THEN 'member' ELSE 'admin' END, ?, ?)",
    ).bind(userId, normalizedEmail, displayName, 'active', nowMs),
    env.DB.prepare('INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)').bind(
      userId,
      nowMs,
    ),
    env.DB.prepare(
      'INSERT INTO mailboxes (id, address, display_name, type, created_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(mailboxId, normalizedEmail, displayName, 'personal', nowMs),
    env.DB.prepare(
      'INSERT INTO mailbox_members (id, mailbox_id, user_id, permission) VALUES (?, ?, ?, ?)',
    ).bind(crypto.randomUUID(), mailboxId, userId, 'owner'),
    env.DB.prepare(
      'INSERT INTO calendars (id, owner_id, name, tone, color, visible, time_zone) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(calendarId, userId, 'Agenda principal', 'secondary', '#0B5BDB', 1, 'America/Sao_Paulo'),
  ]);

  const created = await db.select().from(users).where(eq(users.id, userId)).get();
  if (!created) {
    throw new Error('Failed to provision user');
  }
  return created;
}

export function createKanbanAuthMiddleware(
  options: AppOptions = {},
): MiddlewareHandler<HonoAppContext> {
  return async (c, next) => {
    if (c.req.path === '/api/v1/health') {
      await next();
      return;
    }

    if (c.req.method === 'OPTIONS' && c.req.path === '/api/v1/mcp') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers':
            'Content-Type, Authorization, X-Inova-Ai-Key, Mcp-Session-Id',
        },
      });
    }

    const rawConnectorToken = extractAiConnectorToken(c.req.raw.headers);
    if (rawConnectorToken) {
      const db = createDb(c.env.DB);
      const auth = await authenticateAiConnectorToken(db, rawConnectorToken);
      if (!auth.ok) {
        await recordAuditLog(db, {
          action: 'kanban.auth.denied',
          targetType: 'kanban_api',
          targetId: c.req.path,
          status: 'failure',
          metadata: {
            reason: auth.code,
            method: c.req.method,
            path: c.req.path,
            httpStatus: auth.status,
          },
          ...getRequestAuditContext(c.req.raw.headers),
        });
        return c.json({ error: auth.message, code: auth.code }, auth.status);
      }

      if (c.req.path !== '/api/v1/mcp' && c.req.path !== '/api/v1/me') {
        const requiredScope =
          c.req.method === 'GET' || c.req.method === 'HEAD' ? 'kanban:read' : 'kanban:write';
        if (!hasConnectorScope(auth.scopes, requiredScope)) {
          await recordAuditLog(db, {
            actorUserId: auth.effectiveUser.id,
            actorEmail: auth.effectiveUser.email,
            action: 'kanban.auth.denied',
            targetType: 'kanban_api',
            targetId: c.req.path,
            status: 'failure',
            metadata: {
              reason: 'insufficient_scope',
              requiredScope,
              connectorId: auth.connector.id,
              method: c.req.method,
              path: c.req.path,
              httpStatus: 403,
            },
            ...getRequestAuditContext(c.req.raw.headers),
          });
          return c.json(
            { error: 'Escopo insuficiente no conector de IA.', code: 'insufficient_scope' },
            403,
          );
        }
      }

      c.set('identity', {
        email: auth.effectiveUser.email,
        subject: `ai_connector:${auth.connector.id}`,
      });
      c.set('currentUser', auth.effectiveUser);
      c.set('enabledFeatures', ['kanban', 'docs', 'mail', 'calendar', 'drive']);
      c.set('aiConnector', {
        id: auth.connector.id,
        name: auth.connector.name,
        mode: auth.connector.mode,
        scopes: auth.scopes,
        projectIds: auth.projectIds,
      });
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
            action: 'kanban.auth.denied',
            targetType: 'kanban_api',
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
    const user = await ensureKanbanProvisionedUser(c.env, identity);
    if (user.status === 'disabled') {
      await recordAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'kanban.auth.denied',
        targetType: 'kanban_api',
        targetId: c.req.path,
        status: 'failure',
        metadata: {
          reason: 'account_disabled',
          method: c.req.method,
          path: c.req.path,
        },
        ...getRequestAuditContext(c.req.raw.headers),
      });
      return c.json({ error: 'Account disabled', code: 'account_disabled' }, 403);
    }

    const effectiveFeatures = await listEffectiveFeaturesForUser(db, user.id);
    const enabledFeatures = effectiveFeatures
      .filter((item) => item.enabled)
      .map((item) => item.key);

    if (c.req.path !== '/api/v1/me' && !enabledFeatures.includes('kanban')) {
      return c.json(
        {
          error: 'Módulo InovaFlow desativado para esta conta.',
          code: 'feature_disabled',
        },
        403,
      );
    }

    c.set('identity', identity);
    c.set('currentUser', user);
    c.set('enabledFeatures', enabledFeatures);
    c.set('aiConnector', null);
    await next();
  };
}
