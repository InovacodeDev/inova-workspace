import { Hono } from 'hono';
import { createDb } from '@inovamail/db';
import { ensureInitialDocsSeed, serializeUserSummary } from './server/access.ts';
import { createDocsAuthMiddleware, isLocalDevRequest } from './server/authMiddleware.ts';
import { createAttachmentsRoutes } from './server/routes-attachments.ts';
import { createCommentsRoutes } from './server/routes-comments.ts';
import { createPagesRoutes } from './server/routes-pages.ts';
import { createSearchRoutes } from './server/routes-search.ts';
import { createSpacesRoutes } from './server/routes-spaces.ts';
import type { AppOptions, HonoAppContext, WorkerEnv } from './server/types.ts';

function createApp(options: AppOptions = {}) {
  const instance = new Hono<HonoAppContext>();

  instance.get('/api/v1/health', (c) => {
    return c.json({ ok: true, app: 'inovadocs' });
  });

  instance.use('/api/v1/*', createDocsAuthMiddleware(options));

  instance.get('/api/v1/me', async (c) => {
    const currentUser = c.get('currentUser');
    const enabledFeatures = c.get('enabledFeatures');
    const db = createDb(c.env.DB);
    await ensureInitialDocsSeed(db, currentUser.id);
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
        kanban: localDev
          ? 'http://localhost:8791'
          : (c.env.KANBAN_URL ?? `https://flow.${c.env.ALLOWED_EMAIL_DOMAIN}`),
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

  instance.route('/api/v1', createSpacesRoutes());
  instance.route('/api/v1', createPagesRoutes());
  instance.route('/api/v1', createCommentsRoutes());
  instance.route('/api/v1', createAttachmentsRoutes());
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

export { app, createApp };

export default {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx),
} satisfies ExportedHandler<WorkerEnv>;
