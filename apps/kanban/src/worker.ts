import { Hono } from 'hono';
import { createDb } from '@inovamail/db';
import { ensureInitialKanbanSeed, serializeUserSummary } from './server/access.ts';
import { createKanbanAuthMiddleware, isLocalDevRequest } from './server/authMiddleware.ts';
import { createGithubRoutes } from './server/routes-github.ts';
import { createIssuesRoutes } from './server/routes-issues.ts';
import { createMcpRoutes } from './server/routes-mcp.ts';
import { createProjectsRoutes } from './server/routes-projects.ts';
import { createSprintsRoutes } from './server/routes-sprints.ts';
import type { AppOptions, HonoAppContext, WorkerEnv } from './server/types.ts';

function createApp(options: AppOptions = {}) {
  const instance = new Hono<HonoAppContext>();

  instance.get('/api/v1/health', (c) => {
    return c.json({ ok: true, app: 'inovakanban' });
  });

  instance.use('/api/v1/*', createKanbanAuthMiddleware(options));

  instance.get('/api/v1/me', async (c) => {
    const currentUser = c.get('currentUser');
    const enabledFeatures = c.get('enabledFeatures');
    const db = createDb(c.env.DB);
    await ensureInitialKanbanSeed(db, currentUser.id);
    const localDev = isLocalDevRequest(c.env, c.req.url);

    return c.json({
      user: serializeUserSummary(currentUser),
      enabledFeatures,
      domain: c.env.ALLOWED_EMAIL_DOMAIN,
      teamDomain: c.env.CF_TEAM_DOMAIN,
      appUrl: c.env.APP_URL,
      localDev,
      ecosystemUrls: {
        mail: localDev
          ? 'http://localhost:8788'
          : (c.env.MAIL_URL ?? `https://mail.${c.env.ALLOWED_EMAIL_DOMAIN}`),
        docs: localDev
          ? 'http://localhost:8790'
          : (c.env.DOCS_URL ?? `https://atlas.${c.env.ALLOWED_EMAIL_DOMAIN}`),
        admin: localDev
          ? 'http://localhost:8789'
          : (c.env.ADMIN_URL ?? `https://admin.${c.env.ALLOWED_EMAIL_DOMAIN}`),
      },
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

  instance.route('/api/v1', createProjectsRoutes());
  instance.route('/api/v1', createSprintsRoutes());
  instance.route('/api/v1', createIssuesRoutes());
  instance.route('/api/v1', createGithubRoutes());
  instance.route('/api/v1', createMcpRoutes());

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
