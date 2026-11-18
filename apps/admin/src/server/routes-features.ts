import { and, asc, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  appFeatures,
  createDb,
  listEffectiveFeaturesForUser,
  recordAuditLog,
  userAppAccess,
  users,
} from '@inovamail/db';
import { getRequestAuditContext } from './authMiddleware.ts';
import type { HonoAppContext } from './types.ts';

const patchFeatureSchema = z.object({
  enabledGlobally: z.boolean().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).optional(),
});

const putUserFeatureSchema = z.object({
  enabled: z.boolean().nullable(),
});

export function createFeaturesRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/features', async (c) => {
    const db = createDb(c.env.DB);
    const [featuresList, overrideRows] = await Promise.all([
      db.select().from(appFeatures).orderBy(asc(appFeatures.key)).all(),
      db
        .select({
          id: userAppAccess.id,
          userId: userAppAccess.userId,
          userEmail: users.email,
          userName: users.name,
          featureKey: userAppAccess.featureKey,
          enabled: userAppAccess.enabled,
          grantedBy: userAppAccess.grantedBy,
          updatedAt: userAppAccess.updatedAt,
        })
        .from(userAppAccess)
        .innerJoin(users, eq(userAppAccess.userId, users.id))
        .orderBy(desc(userAppAccess.updatedAt))
        .all(),
    ]);

    return c.json({
      features: featuresList.map((item) => ({
        ...item,
        updatedAt: item.updatedAt.toISOString(),
      })),
      overrides: overrideRows.map((item) => ({
        ...item,
        updatedAt: item.updatedAt.toISOString(),
      })),
    });
  });

  router.patch('/features/:key', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchFeatureSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const key = c.req.param('key');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db.select().from(appFeatures).where(eq(appFeatures.key, key)).get();
    if (!existing) {
      return c.json({ error: 'Módulo não encontrado.' }, 404);
    }

    const updates: Partial<typeof appFeatures.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.enabledGlobally !== undefined) {
      updates.enabledGlobally = parsed.data.enabledGlobally;
    }
    if (parsed.data.name !== undefined) {
      updates.name = parsed.data.name;
    }
    if (parsed.data.description !== undefined) {
      updates.description = parsed.data.description;
    }

    await db.update(appFeatures).set(updates).where(eq(appFeatures.key, key));
    const updated = await db.select().from(appFeatures).where(eq(appFeatures.key, key)).get();

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'feature.global.update',
      targetType: 'app_feature',
      targetId: key,
      status: 'success',
      metadata: {
        enabledGlobally: updated?.enabledGlobally ?? existing.enabledGlobally,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    const resolved = updated ?? existing;
    return c.json({
      feature: {
        ...resolved,
        updatedAt: resolved.updatedAt.toISOString(),
      },
    });
  });

  router.get('/accounts/:id/features', async (c) => {
    const userId = c.req.param('id');
    const db = createDb(c.env.DB);
    const target = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).get();
    if (!target) {
      return c.json({ error: 'Conta não encontrada.' }, 404);
    }

    const effective = await listEffectiveFeaturesForUser(db, userId);
    return c.json({
      userId,
      features: effective.map((item) => ({
        ...item,
        updatedAt: item.updatedAt.toISOString(),
      })),
    });
  });

  router.put('/accounts/:id/features/:key', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = putUserFeatureSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const userId = c.req.param('id');
    const key = c.req.param('key');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);

    const [targetUser, targetFeature] = await Promise.all([
      db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, userId)).get(),
      db.select({ key: appFeatures.key }).from(appFeatures).where(eq(appFeatures.key, key)).get(),
    ]);
    if (!targetUser) {
      return c.json({ error: 'Conta não encontrada.' }, 404);
    }
    if (!targetFeature) {
      return c.json({ error: 'Módulo não encontrado.' }, 404);
    }

    const now = new Date();
    if (parsed.data.enabled === null) {
      await db
        .delete(userAppAccess)
        .where(and(eq(userAppAccess.userId, userId), eq(userAppAccess.featureKey, key)));
    } else {
      await db
        .insert(userAppAccess)
        .values({
          id: crypto.randomUUID(),
          userId,
          featureKey: key,
          enabled: parsed.data.enabled,
          grantedBy: adminUser.id,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [userAppAccess.userId, userAppAccess.featureKey],
          set: {
            enabled: parsed.data.enabled,
            grantedBy: adminUser.id,
            updatedAt: now,
          },
        });
    }

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'feature.user.override',
      targetType: 'user_app_access',
      targetId: `${userId}:${key}`,
      status: 'success',
      metadata: {
        userId,
        targetEmail: targetUser.email,
        featureKey: key,
        enabled: parsed.data.enabled,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    const effective = await listEffectiveFeaturesForUser(db, userId);
    return c.json({
      ok: true,
      userId,
      features: effective.map((item) => ({
        ...item,
        updatedAt: item.updatedAt.toISOString(),
      })),
    });
  });

  return router;
}
