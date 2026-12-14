import { and, eq, lte } from 'drizzle-orm';
import { Hono } from 'hono';
import { AccessAuthError, extractAccessToken, verifyAccessToken } from '@inovamail/auth';
import type { AccessIdentity } from '@inovamail/auth';
import {
  attachments,
  createDb,
  listEffectiveFeaturesForUser,
  mailboxMembers,
  mailboxes,
  messages,
  recordAuditLog,
  threads,
  userSettings,
  users,
} from '@inovamail/db';
import { buildRawEmailR2Key, parseRawEmail } from '@inovamail/mail';
import {
  ensureProvisionedUser,
  getRequestAuditContext,
  isLocalDevRequest,
  serializePublicUser,
} from './server/provisioning.ts';
import { syncDueSubscribedCalendars } from './server/calendar-sync.ts';
import { createAdminRoutes } from './server/routes-admin.ts';
import { createCalendarRoutes } from './server/routes-calendar.ts';
import { createMailRoutes } from './server/routes-mail.ts';
import { createSearchRoutes } from './server/routes-search.ts';
import { createSettingsRoutes, getUserStorageSummary } from './server/routes-settings.ts';
import {
  createOidcProviderRoutes,
  createPublicAuthRoutes,
  createSecurityRoutes,
} from './server/routes-sso.ts';
import type { AppOptions, HonoAppContext, WorkerEnv } from './server/types.ts';

function createApp(options: AppOptions = {}) {
  const instance = new Hono<HonoAppContext>();

  instance.route('/', createOidcProviderRoutes());

  instance.get('/api/v1/health', (c) => {
    return c.json({ ok: true, domain: c.env.ALLOWED_EMAIL_DOMAIN, outboundEnabled: false });
  });

  instance.use('/api/v1/*', async (c, next) => {
    if (c.req.path === '/api/v1/health' || c.req.path.startsWith('/api/v1/public/')) {
      await next();
      return;
    }

    let identity: AccessIdentity;
    if (isLocalDevRequest(c.env, c.req.url)) {
      const localEmail = (
        c.env.LOCAL_DEV_USER_EMAIL ?? `admin@${c.env.ALLOWED_EMAIL_DOMAIN}`
      ).toLowerCase();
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
          return c.json({ error: error.message, code: error.code }, status);
        }
        throw error;
      }
    }

    if (c.env.DB) {
      const db = createDb(c.env.DB);
      const normalizedEmail = identity.email.trim().toLowerCase();
      const existingUser = await db
        .select({ id: users.id, email: users.email, status: users.status })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .get();
      if (existingUser?.status === 'disabled') {
        await recordAuditLog(db, {
          actorUserId: existingUser.id,
          actorEmail: existingUser.email,
          action: 'workspace.auth.denied',
          targetType: 'workspace_api',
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
    }

    c.set('identity', identity);
    await next();
  });

  instance.get('/api/v1/me', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const memberships = await db
      .select({
        mailboxId: mailboxes.id,
        address: mailboxes.address,
        displayName: mailboxes.displayName,
        type: mailboxes.type,
        permission: mailboxMembers.permission,
      })
      .from(mailboxMembers)
      .innerJoin(mailboxes, eq(mailboxMembers.mailboxId, mailboxes.id))
      .where(eq(mailboxMembers.userId, user.id))
      .all();

    const localDev = isLocalDevRequest(c.env, c.req.url);

    const settings = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, user.id))
      .get();
    const storage = await getUserStorageSummary(c.env, user.id);
    const effectiveFeatures = await listEffectiveFeaturesForUser(db, user.id);
    const enabledFeatures = effectiveFeatures
      .filter((item) => item.enabled)
      .map((item) => item.key);

    return c.json({
      user: serializePublicUser(user),
      settings,
      mailboxes: memberships,
      storage,
      enabledFeatures,
      domain: c.env.ALLOWED_EMAIL_DOMAIN,
      teamDomain: c.env.CF_TEAM_DOMAIN,
      localDev,
    });
  });

  instance.post('/api/v1/auth/logout', (c) => {
    return c.json({
      ok: true,
      logoutUrl: c.env.CF_TEAM_DOMAIN
        ? `${c.env.CF_TEAM_DOMAIN.replace(/\/$/, '')}/cdn-cgi/access/logout`
        : null,
    });
  });

  instance.route('/api/v1', createPublicAuthRoutes());
  instance.route('/api/v1', createSecurityRoutes());
  instance.route('/api/v1', createAdminRoutes());
  instance.route('/api/v1', createMailRoutes());
  instance.route('/api/v1', createCalendarRoutes({ fetcher: options.calendarFetcher }));
  instance.route('/api/v1', createSettingsRoutes());
  instance.route('/api/v1', createSearchRoutes());

  instance.all('/api/*', (c) => {
    return c.json({ error: 'Not found' }, 404);
  });

  instance.all('*', (c) => {
    return c.env.ASSETS.fetch(c.req.raw);
  });

  return instance;
}

const app = createApp();

async function handleInboundEmail(message: ForwardableEmailMessage, env: WorkerEnv): Promise<void> {
  const db = createDb(env.DB);
  const targetAddress = message.to.toLowerCase();
  const mailbox = await db
    .select()
    .from(mailboxes)
    .where(eq(mailboxes.address, targetAddress))
    .get();

  if (!mailbox) {
    message.setReject(`Mailbox ${targetAddress} does not exist`);
    return;
  }

  const rawBuffer = await new Response(message.raw).arrayBuffer();
  const messageId = crypto.randomUUID();
  const rawR2Key = buildRawEmailR2Key(mailbox.id, messageId);

  await env.BUCKET.put(rawR2Key, rawBuffer, {
    httpMetadata: { contentType: 'message/rfc822' },
  });

  const parsed = await parseRawEmail(rawBuffer);
  const now = new Date();

  let threadId: string = crypto.randomUUID();
  if (parsed.inReplyTo) {
    const parent = await db
      .select({ threadId: messages.threadId })
      .from(messages)
      .where(eq(messages.internetMessageId, parsed.inReplyTo))
      .get();
    if (parent) {
      threadId = parent.threadId;
    }
  }

  const existingThread = await db.select().from(threads).where(eq(threads.id, threadId)).get();

  if (existingThread) {
    await db
      .update(threads)
      .set({
        lastMessageAt: now,
        messageCount: existingThread.messageCount + 1,
      })
      .where(eq(threads.id, threadId));
  } else {
    await db.insert(threads).values({
      id: threadId,
      mailboxId: mailbox.id,
      subject: parsed.subject,
      lastMessageAt: now,
      messageCount: 1,
    });
  }

  await db.insert(messages).values({
    id: messageId,
    threadId,
    mailboxId: mailbox.id,
    internetMessageId: parsed.messageId,
    inReplyTo: parsed.inReplyTo,
    fromName: parsed.fromName || message.from,
    fromAddr: message.from,
    toJson: JSON.stringify([targetAddress]),
    ccJson: '[]',
    subject: parsed.subject,
    snippet: parsed.snippet,
    bodyText: parsed.text,
    bodyHtml: parsed.html,
    rawR2Key,
    folder: 'inbox',
    category: 'primary',
    isRead: false,
    receivedAt: now,
  });

  for (const item of parsed.attachments) {
    const attachmentId = crypto.randomUUID();
    const attachmentKey = `mail/attachments/${mailbox.id}/${messageId}/${attachmentId}-${item.filename}`;
    await env.BUCKET.put(attachmentKey, item.content, {
      httpMetadata: { contentType: item.mimeType },
    });
    await db.insert(attachments).values({
      id: attachmentId,
      messageId,
      filename: item.filename,
      mimeType: item.mimeType,
      sizeBytes: item.content.byteLength,
      r2Key: attachmentKey,
      contentId: item.contentId,
      disposition: item.disposition,
    });
  }
}

async function wakeExpiredSnoozes(env: WorkerEnv): Promise<void> {
  const db = createDb(env.DB);
  const now = new Date();
  await db
    .update(messages)
    .set({ folder: 'inbox', snoozedUntil: null })
    .where(and(eq(messages.folder, 'snoozed'), lte(messages.snoozedUntil, now)));
}

export { app, createApp };

export default {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx),
  email: async (message, env) => {
    await handleInboundEmail(message, env);
  },
  scheduled: async (_controller, env) => {
    await wakeExpiredSnoozes(env);
    await syncDueSubscribedCalendars(env);
  },
} satisfies ExportedHandler<WorkerEnv>;
