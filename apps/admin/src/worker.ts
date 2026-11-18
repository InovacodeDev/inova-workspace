import { Hono } from 'hono';
import {
  createAdminAuthMiddleware,
  isLocalDevRequest,
  serializeAdminAccount,
} from './server/authMiddleware.ts';
import { createAccountsRoutes } from './server/routes-accounts.ts';
import { createAuditRoutes } from './server/routes-audit.ts';
import { createFeaturesRoutes } from './server/routes-features.ts';
import { createMailboxesRoutes } from './server/routes-mailboxes.ts';
import { createOverviewRoutes } from './server/routes-overview.ts';
import type { AppOptions, HonoAppContext, WorkerEnv } from './server/types.ts';

function createApp(options: AppOptions = {}) {
  const instance = new Hono<HonoAppContext>();

  instance.get('/api/v1/health', (c) => {
    return c.json({ ok: true, app: 'inovadash' });
  });

  instance.use('/api/v1/*', createAdminAuthMiddleware(options));

  instance.get('/api/v1/me', (c) => {
    const adminUser = c.get('adminUser');
    return c.json({
      user: serializeAdminAccount(adminUser),
      domain: c.env.ALLOWED_EMAIL_DOMAIN,
      teamDomain: c.env.CF_TEAM_DOMAIN,
      appUrl: c.env.APP_URL,
      localDev: isLocalDevRequest(c.env, c.req.url),
    });
  });

  instance.route('/api/v1', createOverviewRoutes());
  instance.route('/api/v1', createAccountsRoutes());
  instance.route('/api/v1', createMailboxesRoutes());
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
