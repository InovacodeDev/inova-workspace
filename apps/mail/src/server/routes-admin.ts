import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { generateOpaqueToken, sha256Hex } from '@inovamail/auth';
import {
  activationTokens,
  buildAuditLogRecord,
  createDb,
  mailboxes,
  oidcClients,
  passkeys,
  recordAuditLog,
  ssoSessions,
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
    if (actor.role !== 'admin' || actor.status !== 'active') {
      return c.json({ error: 'Permissão restrita a administradores ativos.' }, 403);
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
    const [existingUser, existingMailbox] = await Promise.all([
      db.select({ id: users.id }).from(users).where(eq(users.email, email)).get(),
      db.select({ id: mailboxes.id }).from(mailboxes).where(eq(mailboxes.address, email)).get(),
    ]);
    if (existingUser || existingMailbox) {
      return c.json({ error: 'Já existe uma conta cadastrada com este e-mail.' }, 409);
    }

    const actor = await ensureProvisionedUser(c.env, c.get('identity'));
    const userId = crypto.randomUUID();
    const mailboxId = crypto.randomUUID();
    const calendarId = crypto.randomUUID();
    const now = new Date();
    const nowMs = now.getTime();
    const rawToken = generateOpaqueToken(24);
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(nowMs + 48 * 3600_000);
    const trimmedName = parsed.data.name.trim();
    const recoveryEmail = parsed.data.recoveryEmail.trim().toLowerCase();
    const auditRecord = buildAuditLogRecord({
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
      createdAt: now,
      ...getRequestAuditContext(c.req.raw.headers),
    });

    await c.env.DB.batch([
      c.env.DB.prepare(
        'INSERT INTO users (id, email, name, recovery_email, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(userId, email, trimmedName, recoveryEmail, parsed.data.role, 'pending', nowMs),
      c.env.DB.prepare('INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)').bind(
        userId,
        nowMs,
      ),
      c.env.DB.prepare(
        'INSERT INTO mailboxes (id, address, display_name, type, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(mailboxId, email, trimmedName, 'personal', nowMs),
      c.env.DB.prepare(
        'INSERT INTO mailbox_members (id, mailbox_id, user_id, permission) VALUES (?, ?, ?, ?)',
      ).bind(crypto.randomUUID(), mailboxId, userId, 'owner'),
      c.env.DB.prepare(
        'INSERT INTO calendars (id, owner_id, name, tone, color, visible, time_zone) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        calendarId,
        userId,
        'Agenda principal',
        'secondary',
        '#0B5BDB',
        1,
        'America/Sao_Paulo',
      ),
      c.env.DB.prepare(
        'INSERT INTO activation_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(crypto.randomUUID(), userId, tokenHash, expiresAt.getTime(), nowMs),
      c.env.DB.prepare(
        'INSERT INTO audit_logs (id, actor_user_id, actor_email, action, target_type, target_id, status, metadata_json, ip_address, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        auditRecord.id,
        auditRecord.actorUserId,
        auditRecord.actorEmail,
        auditRecord.action,
        auditRecord.targetType,
        auditRecord.targetId,
        auditRecord.status,
        auditRecord.metadataJson,
        auditRecord.ipAddress,
        auditRecord.userAgent,
        auditRecord.createdAt.getTime(),
      ),
    ]);

    const origin = new URL(c.req.url).origin;
    const activationUrl = `${origin}/activate?token=${encodeURIComponent(rawToken)}`;

    return c.json(
      {
        user: {
          id: userId,
          email,
          name: trimmedName,
          recoveryEmail,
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
    if (target.status === 'disabled') {
      return c.json({ error: 'Conta desabilitada não pode gerar token de ativação.' }, 400);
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

    const actor = await ensureProvisionedUser(c.env, c.get('identity'));
    const nextRole = parsed.data.role ?? existing.role;
    const nextStatus = parsed.data.status ?? existing.status;
    const isActiveAdmin = existing.role === 'admin' && existing.status === 'active';
    const losesActiveAdmin = isActiveAdmin && (nextRole !== 'admin' || nextStatus !== 'active');

    if (losesActiveAdmin) {
      const activeAdminsRow = await db
        .select({ count: sql<number>`count(*)` })
        .from(users)
        .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
        .get();
      if (Number(activeAdminsRow?.count ?? 0) <= 1) {
        await recordAuditLog(db, {
          actorUserId: actor.id,
          actorEmail: actor.email,
          action: 'admin.user.updated',
          targetType: 'user',
          targetId: userId,
          status: 'failure',
          metadata: {
            reason: 'last_active_admin_lockout',
            targetEmail: existing.email,
            requestedRole: parsed.data.role ?? null,
            requestedStatus: parsed.data.status ?? null,
          },
          ...getRequestAuditContext(c.req.raw.headers),
        });
        return c.json({ error: 'Cannot demote or disable the last active administrator' }, 400);
      }
    }

    const updates: Partial<typeof users.$inferInsert> = {};
    if (parsed.data.status !== undefined) updates.status = parsed.data.status;
    if (parsed.data.role !== undefined) updates.role = parsed.data.role;

    if (Object.keys(updates).length > 0) {
      const whereClause = losesActiveAdmin
        ? and(
            eq(users.id, userId),
            sql`(SELECT count(*) FROM users WHERE role = 'admin' AND status = 'active') > 1`,
          )
        : eq(users.id, userId);
      const updatedRows = await db
        .update(users)
        .set(updates)
        .where(whereClause)
        .returning({ id: users.id });

      if (updatedRows.length === 0) {
        if (losesActiveAdmin) {
          await recordAuditLog(db, {
            actorUserId: actor.id,
            actorEmail: actor.email,
            action: 'admin.user.updated',
            targetType: 'user',
            targetId: userId,
            status: 'failure',
            metadata: {
              reason: 'last_active_admin_lockout',
              targetEmail: existing.email,
              requestedRole: parsed.data.role ?? null,
              requestedStatus: parsed.data.status ?? null,
            },
            ...getRequestAuditContext(c.req.raw.headers),
          });
          return c.json({ error: 'Cannot demote or disable the last active administrator' }, 400);
        }
        return c.json({ error: 'Conta não encontrada.' }, 404);
      }

      if (nextStatus === 'disabled') {
        await Promise.all([
          db
            .delete(activationTokens)
            .where(and(eq(activationTokens.userId, userId), isNull(activationTokens.usedAt))),
          db.delete(ssoSessions).where(eq(ssoSessions.userId, userId)),
        ]);
      }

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
