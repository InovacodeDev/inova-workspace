import { asc, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { createDb, docPageStars, docPages, docSpaceMembers, docSpaces, users } from '@inovamail/db';
import { parseLabelsJson, serializeUserSummary } from './access.ts';
import { DOC_TEMPLATES } from './templates.ts';
import type { HonoAppContext, UserRecord } from './types.ts';

async function listAccessibleSpaces(db: ReturnType<typeof createDb>, currentUser: UserRecord) {
  const [allSpaces, myMemberships] = await Promise.all([
    db.select().from(docSpaces).orderBy(asc(docSpaces.name)).all(),
    db.select().from(docSpaceMembers).where(eq(docSpaceMembers.userId, currentUser.id)).all(),
  ]);

  const mySpaceSet = new Set(myMemberships.map((item) => item.spaceId));
  return allSpaces.filter(
    (space) =>
      currentUser.role === 'admin' || space.visibility === 'workspace' || mySpaceSet.has(space.id),
  );
}

export function createSearchRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/templates', (c) => {
    return c.json({ templates: DOC_TEMPLATES });
  });

  router.get('/overview', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');

    const visibleSpaces = await listAccessibleSpaces(db, currentUser);
    const spaceMap = new Map(visibleSpaces.map((s) => [s.id, s]));
    const visibleSpaceIds = visibleSpaces.map((s) => s.id);

    if (visibleSpaceIds.length === 0) {
      return c.json({
        stats: { spaces: 0, publishedPages: 0, drafts: 0, starred: 0 },
        starredPages: [],
        recentPages: [],
        draftPages: [],
        trashedPages: [],
      });
    }

    const [allPages, myStars] = await Promise.all([
      db
        .select()
        .from(docPages)
        .where(inArray(docPages.spaceId, visibleSpaceIds))
        .orderBy(desc(docPages.updatedAt))
        .all(),
      db
        .select({ pageId: docPageStars.pageId })
        .from(docPageStars)
        .where(eq(docPageStars.userId, currentUser.id))
        .all(),
    ]);

    const starredIds = new Set(myStars.map((s) => s.pageId));
    const userIds = Array.from(new Set(allPages.map((p) => p.updatedBy)));
    const userRows =
      userIds.length > 0
        ? await db
            .select({
              id: users.id,
              email: users.email,
              name: users.name,
              role: users.role,
              status: users.status,
            })
            .from(users)
            .where(inArray(users.id, userIds))
            .all()
        : [];
    const usersMap = new Map(userRows.map((u) => [u.id, serializeUserSummary(u)]));

    const activePages = allPages.filter((page) => page.trashedAt === null);
    const trashedPages = allPages.filter((page) => page.trashedAt !== null);

    const toCard = (page: typeof docPages.$inferSelect) => {
      const space = spaceMap.get(page.spaceId);
      return {
        id: page.id,
        spaceId: page.spaceId,
        spaceKey: space?.key ?? '',
        spaceName: space?.name ?? '',
        spaceTone: space?.tone ?? 'primary',
        title: page.title,
        icon: page.icon,
        excerpt: page.excerpt,
        status: page.status,
        labels: parseLabelsJson(page.labelsJson),
        version: page.version,
        starred: starredIds.has(page.id),
        updater: usersMap.get(page.updatedBy) ?? null,
        trashedAt: page.trashedAt ? page.trashedAt.toISOString() : null,
        updatedAt: page.updatedAt.toISOString(),
      };
    };

    const starredCards = activePages.filter((page) => starredIds.has(page.id)).map(toCard);
    const draftCards = activePages
      .filter((page) => page.status === 'draft' && page.createdBy === currentUser.id)
      .map(toCard);
    const recentCards = activePages.slice(0, 12).map(toCard);

    return c.json({
      stats: {
        spaces: visibleSpaces.length,
        publishedPages: activePages.filter((p) => p.status === 'published').length,
        drafts: draftCards.length,
        starred: starredCards.length,
      },
      starredPages: starredCards,
      recentPages: recentCards,
      draftPages: draftCards,
      trashedPages: trashedPages.map(toCard),
    });
  });

  router.get('/search', async (c) => {
    const db = createDb(c.env.DB);
    const currentUser = c.get('currentUser');
    const query = (c.req.query('q') ?? '').trim().toLowerCase();
    const spaceFilter = (c.req.query('spaceId') ?? '').trim();
    const labelFilter = (c.req.query('label') ?? '').trim().toLowerCase();
    const statusFilter = (c.req.query('status') ?? '').trim();

    const visibleSpaces = await listAccessibleSpaces(db, currentUser);
    const targetSpaces = spaceFilter
      ? visibleSpaces.filter((space) => space.id === spaceFilter)
      : visibleSpaces;
    const spaceMap = new Map(targetSpaces.map((s) => [s.id, s]));
    const targetSpaceIds = targetSpaces.map((s) => s.id);

    if (targetSpaceIds.length === 0) {
      return c.json({ results: [] });
    }

    const pages = await db
      .select()
      .from(docPages)
      .where(inArray(docPages.spaceId, targetSpaceIds))
      .orderBy(desc(docPages.updatedAt))
      .all();

    const matched = pages
      .filter((page) => page.trashedAt === null)
      .filter((page) => {
        if (statusFilter && page.status !== statusFilter) return false;
        const labels = parseLabelsJson(page.labelsJson);
        if (labelFilter && !labels.some((lbl) => lbl.toLowerCase() === labelFilter)) {
          return false;
        }
        if (!query) return true;
        return (
          page.title.toLowerCase().includes(query) ||
          page.contentMarkdown.toLowerCase().includes(query) ||
          labels.some((lbl) => lbl.toLowerCase().includes(query))
        );
      })
      .slice(0, 40)
      .map((page) => {
        const space = spaceMap.get(page.spaceId);
        return {
          id: page.id,
          spaceId: page.spaceId,
          spaceKey: space?.key ?? '',
          spaceName: space?.name ?? '',
          title: page.title,
          icon: page.icon,
          excerpt: page.excerpt,
          status: page.status,
          labels: parseLabelsJson(page.labelsJson),
          version: page.version,
          updatedAt: page.updatedAt.toISOString(),
        };
      });

    return c.json({ results: matched });
  });

  return router;
}
