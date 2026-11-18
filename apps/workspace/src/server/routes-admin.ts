import { desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { generateOpaqueToken, sha256Hex } from '@inovamail/auth';
import {
  activationTokens,
  calendars,
  createDb,
  mailboxMembers,
  mailboxes,
  oidcClients,
  passkeys,
  recordAuditLog,
  userSettings,
  users,
} from '@inovamail/db';
import { ensureProvisionedUser, getRequestAuditContext } from './provisioning.ts';
import type { HonoAppContext } from './types.ts';

const createUserSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email().max(200),
  recoveryEmail: z.string().email().max(200),
  role: z.enum(['admin', 'member']).default('member'),
});

const patchUserSchema = z.object({
  status: z.enum(['active', 'disabled']).optional(),
  role: z.enum(['admin', 'member']).optional(),
});

const createClientSchema = z.object({
  name: z.string().min(1).max(80),
  redirectUris: z.array(z.string().url()).min(1).max(10),
});

export function createAdminRoutes() {
  const admin = new Hono<HonoAppContext>();

  admin.use('/admin/*', async (c, next) => {
    const identity = c.get('identity');
    const actor = await ensureProvisionedUser(c.env, identity);
    if (actor.role !== 'admin') {
      return c.json({ error: 'Permissão restrita a administradores.' }, 403);
    }
    await next();
  });

  admin.get('/admin/users', async (c) => {
    const db = createDb(c.env.DB);
    const allUsers = await db.select().from(users).orderBy(desc(users.createdAt)).all();
    const passkeyCounts = await db
      .select({
        userId: passkeys.userId,
        count: sql<number>`count(*)`,
      })
      .from(passkeys)
      .groupBy(passkeys.userId)
      .all();
    const countMap = new Map(passkeyCounts.map((row) => [row.userId, Number(row.count)]));

    return c.json({
      users: allUsers.map((item) => ({
        id: item.id,
        email: item.email,
        name: item.name,
        recoveryEmail: item.recoveryEmail,
        role: item.role,
        status: item.status,
        hasPassword: Boolean(item.passwordHash),
        passkeyCount: countMap.get(item.id) ?? 0,
        activatedAt: item.activatedAt ? item.activatedAt.toISOString() : null,
        createdAt: item.createdAt.toISOString(),
      })),
    });
  });

  admin.post('/admin/users', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para criação de conta.', issues: parsed.error.issues },
        400,
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const expectedSuffix = `@${c.env.ALLOWED_EMAIL_DOMAIN.toLowerCase()}`;
    if (!email.endsWith(expectedSuffix)) {
      return c.json({ error: `O e-mail corporativo deve terminar com ${expectedSuffix}.` }, 400);
    }

    const db = createDb(c.env.DB);
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .get();
    if (existing) {
      return c.json({ error: 'Já existe uma conta cadastrada com este e-mail.' }, 409);
    }

    const userId = crypto.randomUUID();
    const mailboxId = crypto.randomUUID();
    const calendarId = crypto.randomUUID();
    const now = new Date();
    const rawToken = generateOpaqueToken(24);
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 48 * 3600_000);

    await db.insert(users).values({
      id: userId,
      email,
      name: parsed.data.name.trim(),
      recoveryEmail: parsed.data.recoveryEmail.trim().toLowerCase(),
      role: parsed.data.role,
      status: 'pending',
      createdAt: now,
    });
    await db.insert(userSettings).values({ userId, updatedAt: now });
    await db.insert(mailboxes).values({
      id: mailboxId,
      address: email,
      displayName: parsed.data.name.trim(),
      type: 'personal',
      createdAt: now,
    });
    await db.insert(mailboxMembers).values({
      id: crypto.randomUUID(),
      mailboxId,
      userId,
      permission: 'owner',
    });
    await db.insert(calendars).values({
      id: calendarId,
      ownerId: userId,
      name: 'Agenda principal',
      tone: 'secondary',
      color: '#0B5BDB',
      visible: true,
    });
    await db.insert(activationTokens).values({
      id: crypto.randomUUID(),
      userId,
      tokenHash,
      expiresAt,
      createdAt: now,
    });

    const actor = await ensureProvisionedUser(c.env, c.get('identity'));
    await recordAuditLog(db, {
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'admin.user.created',
      targetType: 'user',
      targetId: userId,
      status: 'success',
      metadata: {
        email,
        role: parsed.data.role,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    const origin = new URL(c.req.url).origin;
    const activationUrl = `${origin}/activate?token=${encodeURIComponent(rawToken)}`;

    return c.json(
      {
        user: {
          id: userId,
          email,
          name: parsed.data.name.trim(),
          recoveryEmail: parsed.data.recoveryEmail.trim().toLowerCase(),
          role: parsed.data.role,
          status: 'pending' as const,
          hasPassword: false,
          passkeyCount: 0,
          activatedAt: null,
          createdAt: now.toISOString(),
        },
        token: rawToken,
        activationUrl,
        expiresAt: expiresAt.toISOString(),
      },
      201,
    );
  });

  admin.post('/admin/users/:id/regenerate-token', async (c) => {
    const userId = c.req.param('id');
    const db = createDb(c.env.DB);
    const target = await db.select().from(users).where(eq(users.id, userId)).get();
    if (!target) {
      return c.json({ error: 'Conta não encontrada.' }, 404);
    }

    await db.delete(activationTokens).where(eq(activationTokens.userId, userId));

    const rawToken = generateOpaqueToken(24);
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 48 * 3600_000);
    await db.insert(activationTokens).values({
      id: crypto.randomUUID(),
      userId,
      tokenHash,
      expiresAt,
    });

    const actor = await ensureProvisionedUser(c.env, c.get('identity'));
    await recordAuditLog(db, {
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'admin.user.updated',
      targetType: 'user',
      targetId: userId,
      status: 'success',
      metadata: {
        operation: 'regenerate_activation_token',
        targetEmail: target.email,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    const origin = new URL(c.req.url).origin;
    return c.json({
      token: rawToken,
      activationUrl: `${origin}/activate?token=${encodeURIComponent(rawToken)}`,
      expiresAt: expiresAt.toISOString(),
    });
  });

  admin.patch('/admin/users/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchUserSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const userId = c.req.param('id');
    const db = createDb(c.env.DB);
    const existing = await db.select().from(users).where(eq(users.id, userId)).get();
    if (!existing) {
      return c.json({ error: 'Conta não encontrada.' }, 404);
    }

    const updates: Partial<typeof users.$inferInsert> = {};
    if (parsed.data.status !== undefined) updates.status = parsed.data.status;
    if (parsed.data.role !== undefined) updates.role = parsed.data.role;

    if (Object.keys(updates).length > 0) {
      await db.update(users).set(updates).where(eq(users.id, userId));
      const actor = await ensureProvisionedUser(c.env, c.get('identity'));
      await recordAuditLog(db, {
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'admin.user.updated',
        targetType: 'user',
        targetId: userId,
        status: 'success',
        metadata: {
          targetEmail: existing.email,
          changes: updates,
        },
        ...getRequestAuditContext(c.req.raw.headers),
      });
    }

    return c.json({ ok: true });
  });

  admin.get('/admin/oidc-clients', async (c) => {
    const db = createDb(c.env.DB);
    const list = await db.select().from(oidcClients).orderBy(desc(oidcClients.createdAt)).all();
    return c.json({
      clients: list.map((item) => ({
        id: item.id,
        name: item.name,
        redirectUris: JSON.parse(item.redirectUrisJson) as string[],
        createdAt: item.createdAt.toISOString(),
      })),
    });
  });

  admin.post('/admin/oidc-clients', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createClientSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para aplicação SSO.', issues: parsed.error.issues },
        400,
      );
    }

    const identity = c.get('identity');
    const actor = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const clientId = `inova_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const clientSecret = generateOpaqueToken(32);
    const clientSecretHash = await sha256Hex(clientSecret);
    const now = new Date();

    await db.insert(oidcClients).values({
      id: clientId,
      name: parsed.data.name.trim(),
      clientSecretHash,
      redirectUrisJson: JSON.stringify(parsed.data.redirectUris),
      createdBy: actor.id,
      createdAt: now,
    });

    await recordAuditLog(db, {
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'admin.oidc_client.created',
      targetType: 'oidc_client',
      targetId: clientId,
      status: 'success',
      metadata: {
        name: parsed.data.name.trim(),
        redirectUrisCount: parsed.data.redirectUris.length,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json(
      {
        client: {
          id: clientId,
          name: parsed.data.name.trim(),
          redirectUris: parsed.data.redirectUris,
          createdAt: now.toISOString(),
        },
        clientSecret,
      },
      201,
    );
  });

  admin.delete('/admin/oidc-clients/:id', async (c) => {
    const clientId = c.req.param('id');
    const db = createDb(c.env.DB);
    const existing = await db
      .select({ id: oidcClients.id, name: oidcClients.name })
      .from(oidcClients)
      .where(eq(oidcClients.id, clientId))
      .get();

    await db.delete(oidcClients).where(eq(oidcClients.id, clientId));

    if (existing) {
      const actor = await ensureProvisionedUser(c.env, c.get('identity'));
      await recordAuditLog(db, {
        actorUserId: actor.id,
        actorEmail: actor.email,
        action: 'admin.oidc_client.deleted',
        targetType: 'oidc_client',
        targetId: clientId,
        status: 'success',
        metadata: { name: existing.name },
        ...getRequestAuditContext(c.req.raw.headers),
      });
    }

    return c.json({ ok: true });
  });

  return admin;
}
