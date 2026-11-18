import { and, eq, gt, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createDb, listEffectiveFeaturesForUser, passkeys, ssoSessions } from '@inovamail/db';
import {
  createAdminAuthMiddleware,
  isLocalDevRequest,
  serializeAdminAccount,
} from './server/authMiddleware.ts';
import { createAccountsRoutes } from './server/routes-accounts.ts';
import { createAuditRoutes } from './server/routes-audit.ts';
import { createConnectorsRoutes } from './server/routes-connectors.ts';
import { createFeaturesRoutes } from './server/routes-features.ts';
import { createGithubAdminRoutes } from './server/routes-github.ts';
import { createMailboxesRoutes } from './server/routes-mailboxes.ts';
import { createOverviewRoutes } from './server/routes-overview.ts';
import type { AppOptions, HonoAppContext, WorkerEnv } from './server/types.ts';

function createApp(options: AppOptions = {}) {
  const instance = new Hono<HonoAppContext>();

  instance.get('/api/v1/health', (c) => {
    return c.json({ ok: true, app: 'inovaadmin' });
  });

  instance.use('/api/v1/*', createAdminAuthMiddleware(options));

  instance.get('/api/v1/me', async (c) => {
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const now = new Date();
    const [passkeyRow, sessionRow, effectiveFeatures] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)` })
        .from(passkeys)
        .where(eq(passkeys.userId, adminUser.id))
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(ssoSessions)
        .where(and(eq(ssoSessions.userId, adminUser.id), gt(ssoSessions.expiresAt, now)))
        .get(),
      listEffectiveFeaturesForUser(db, adminUser.id),
    ]);
    const enabledFeatures = effectiveFeatures
      .filter((item) => item.enabled)
      .map((item) => item.key);

    return c.json({
      user: serializeAdminAccount(adminUser, {
        passkeyCount: Number(passkeyRow?.count ?? 0),
        activeSessionCount: Number(sessionRow?.count ?? 0),
      }),
      enabledFeatures,
      domain: c.env.ALLOWED_EMAIL_DOMAIN,
      teamDomain: c.env.CF_TEAM_DOMAIN,
      appUrl: c.env.APP_URL,
      localDev: isLocalDevRequest(c.env, c.req.url),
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

  instance.route('/api/v1', createOverviewRoutes());
  instance.route('/api/v1', createAccountsRoutes());
  instance.route('/api/v1', createMailboxesRoutes());
  instance.route('/api/v1', createConnectorsRoutes());
  instance.route('/api/v1', createGithubAdminRoutes());
  instance.route('/api/v1', createFeaturesRoutes());
  instance.route('/api/v1', createAuditRoutes());

  instance.all('/api/*', (c) => {
    return c.json({ error: 'Not found' }, 404);
  });

  instance.all('*', (c) => {
    return c.env.ASSETS.fetch(c.req.raw);
  });

  return instance;
}

const app = createApp();

export { app, createApp };

export default {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx),
} satisfies ExportedHandler<WorkerEnv>;
