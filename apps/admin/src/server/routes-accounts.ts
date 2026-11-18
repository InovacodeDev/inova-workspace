import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { generateOpaqueToken, sha256Hex } from '@inovamail/auth';
import {
  activationTokens,
  createDb,
  listEffectiveFeaturesForUser,
  mailboxes,
  oidcClients,
  oidcSigningKeys,
  passkeys,
  recordAuditLog,
  ssoSessions,
  users,
} from '@inovamail/db';
import {
  getRequestAuditContext,
  resolveWorkspaceOrigin,
  serializeAdminAccount,
} from './authMiddleware.ts';
import type { HonoAppContext } from './types.ts';

const createAccountSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  recoveryEmail: z.string().trim().email().max(200),
  role: z.enum(['admin', 'member']).default('member'),
});

const patchAccountSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  recoveryEmail: z.string().trim().email().max(200).nullable().optional(),
  role: z.enum(['admin', 'member']).optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

const createClientSchema = z.object({
  name: z.string().trim().min(1).max(80),
  redirectUris: z.array(z.string().url()).min(1).max(10),
});

export function createAccountsRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/accounts', async (c) => {
    const db = createDb(c.env.DB);
    const now = new Date();
    const [allUsers, passkeyCounts, sessionCounts] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)).all(),
      db
        .select({
          userId: passkeys.userId,
          count: sql<number>`count(*)`,
        })
        .from(passkeys)
        .groupBy(passkeys.userId)
        .all(),
      db
        .select({
          userId: ssoSessions.userId,
          count: sql<number>`count(*)`,
        })
        .from(ssoSessions)
        .where(gt(ssoSessions.expiresAt, now))
        .groupBy(ssoSessions.userId)
        .all(),
    ]);

    const passkeyMap = new Map(passkeyCounts.map((row) => [row.userId, Number(row.count)]));
    const sessionMap = new Map(sessionCounts.map((row) => [row.userId, Number(row.count)]));

    return c.json({
      accounts: allUsers.map((item) =>
        serializeAdminAccount(item, {
          passkeyCount: passkeyMap.get(item.id) ?? 0,
          activeSessionCount: sessionMap.get(item.id) ?? 0,
        }),
      ),
    });
  });

  router.get('/accounts/:id', async (c) => {
    const userId = c.req.param('id');
    const db = createDb(c.env.DB);
    const target = await db.select().from(users).where(eq(users.id, userId)).get();
    if (!target) {
      return c.json({ error: 'Conta não encontrada.' }, 404);
    }

    const now = new Date();
    const [userPasskeys, userSessions, features] = await Promise.all([
      db
        .select({
          id: passkeys.id,
          name: passkeys.name,
          deviceType: passkeys.deviceType,
          backedUp: passkeys.backedUp,
          lastUsedAt: passkeys.lastUsedAt,
          createdAt: passkeys.createdAt,
        })
        .from(passkeys)
        .where(eq(passkeys.userId, userId))
        .orderBy(desc(passkeys.createdAt))
        .all(),
      db
        .select({
          id: ssoSessions.id,
          expiresAt: ssoSessions.expiresAt,
          createdAt: ssoSessions.createdAt,
        })
        .from(ssoSessions)
        .where(and(eq(ssoSessions.userId, userId), gt(ssoSessions.expiresAt, now)))
        .orderBy(desc(ssoSessions.createdAt))
        .all(),
      listEffectiveFeaturesForUser(db, userId),
    ]);

    return c.json({
      account: serializeAdminAccount(target, {
        passkeyCount: userPasskeys.length,
        activeSessionCount: userSessions.length,
      }),
      passkeys: userPasskeys.map((item) => ({
        id: item.id,
        name: item.name,
        deviceType: item.deviceType,
        backedUp: item.backedUp,
        lastUsedAt: item.lastUsedAt ? item.lastUsedAt.toISOString() : null,
        createdAt: item.createdAt.toISOString(),
      })),
      activeSessions: userSessions.map((item) => ({
        id: item.id,
        expiresAt: item.expiresAt.toISOString(),
        createdAt: item.createdAt.toISOString(),
      })),
      features: features.map((item) => ({
        ...item,
        updatedAt: item.updatedAt.toISOString(),
      })),
    });
  });

  router.post('/accounts', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createAccountSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para criação de conta.', issues: parsed.error.issues },
        400,
      );
    }

    const email = parsed.data.email.toLowerCase();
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
      return c.json({ error: 'Já existe uma conta ou caixa com este endereço.' }, 409);
    }

    const adminUser = c.get('adminUser');
    const userId = crypto.randomUUID();
    const mailboxId = crypto.randomUUID();
    const calendarId = crypto.randomUUID();
    const now = new Date();
    const nowMs = now.getTime();
    const rawToken = generateOpaqueToken(24);
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(nowMs + 48 * 3600_000);
    const recoveryEmail = parsed.data.recoveryEmail.toLowerCase();

    await c.env.DB.batch([
      c.env.DB.prepare(
        'INSERT INTO users (id, email, name, recovery_email, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(userId, email, parsed.data.name, recoveryEmail, parsed.data.role, 'pending', nowMs),
      c.env.DB.prepare('INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)').bind(
        userId,
        nowMs,
      ),
      c.env.DB.prepare(
        'INSERT INTO mailboxes (id, address, display_name, type, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(mailboxId, email, parsed.data.name, 'personal', nowMs),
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
    ]);

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'account.create',
      targetType: 'user',
      targetId: userId,
      status: 'success',
      metadata: {
        email,
        role: parsed.data.role,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    const activationUrl = `${resolveWorkspaceOrigin(c.env)}/activate?token=${encodeURIComponent(rawToken)}`;

    return c.json(
      {
        account: {
          id: userId,
          email,
          name: parsed.data.name,
          recoveryEmail,
          role: parsed.data.role,
          status: 'pending' as const,
          hasPassword: false,
          passkeyCount: 0,
          activeSessionCount: 0,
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

  router.patch('/accounts/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchAccountSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const userId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db.select().from(users).where(eq(users.id, userId)).get();
    if (!existing) {
      return c.json({ error: 'Conta não encontrada.' }, 404);
    }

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
          actorUserId: adminUser.id,
          actorEmail: adminUser.email,
          action: 'account.update',
          targetType: 'user',
          targetId: userId,
          status: 'failure',
          metadata: {
            reason: 'last_active_admin_lockout',
            selfAction: existing.id === adminUser.id,
            requestedRole: parsed.data.role ?? null,
            requestedStatus: parsed.data.status ?? null,
          },
          ...getRequestAuditContext(c.req.raw.headers),
        });
        return c.json(
          { error: 'Não é permitido rebaixar ou desativar o último administrador ativo.' },
          400,
        );
      }
    }

    const updates: Partial<typeof users.$inferInsert> = {};
    const setClauses: string[] = [];
    const setParams: Array<string | null> = [];
    if (parsed.data.name !== undefined) {
      updates.name = parsed.data.name;
      setClauses.push('name = ?');
      setParams.push(parsed.data.name);
    }
    if (parsed.data.recoveryEmail !== undefined) {
      const normalizedRecovery = parsed.data.recoveryEmail
        ? parsed.data.recoveryEmail.toLowerCase()
        : null;
      updates.recoveryEmail = normalizedRecovery;
      setClauses.push('recovery_email = ?');
      setParams.push(normalizedRecovery);
    }
    if (parsed.data.role !== undefined) {
      updates.role = parsed.data.role;
      setClauses.push('role = ?');
      setParams.push(parsed.data.role);
    }
    if (parsed.data.status !== undefined) {
      updates.status = parsed.data.status;
      setClauses.push('status = ?');
      setParams.push(parsed.data.status);
    }

    if (Object.keys(updates).length > 0) {
      let updatedCount = 0;

      if (nextStatus === 'disabled') {
        const guardClause = losesActiveAdmin
          ? " AND (SELECT count(*) FROM users WHERE role = 'admin' AND status = 'active') > 1"
          : '';
        const updateSql = `UPDATE users SET ${setClauses.join(', ')} WHERE id = ?${guardClause} RETURNING id`;
        const batchResults = await c.env.DB.batch([
          c.env.DB.prepare(updateSql).bind(...setParams, userId),
          c.env.DB.prepare(
            "DELETE FROM activation_tokens WHERE user_id = ? AND used_at IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'disabled')",
          ).bind(userId, userId),
          c.env.DB.prepare(
            "DELETE FROM sso_sessions WHERE user_id = ? AND EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'disabled')",
          ).bind(userId, userId),
        ]);
        updatedCount = batchResults[0]?.results?.length ?? 0;
      } else {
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
        updatedCount = updatedRows.length;
      }

      if (updatedCount === 0) {
        if (losesActiveAdmin) {
          await recordAuditLog(db, {
            actorUserId: adminUser.id,
            actorEmail: adminUser.email,
            action: 'account.update',
            targetType: 'user',
            targetId: userId,
            status: 'failure',
            metadata: {
              reason: 'last_active_admin_lockout',
              selfAction: existing.id === adminUser.id,
              requestedRole: parsed.data.role ?? null,
              requestedStatus: parsed.data.status ?? null,
            },
            ...getRequestAuditContext(c.req.raw.headers),
          });
          return c.json({ error: 'Cannot demote or disable the last active administrator' }, 400);
        }
        return c.json({ error: 'Conta não encontrada.' }, 404);
      }
    }

    const updated = await db.select().from(users).where(eq(users.id, userId)).get();
    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'account.update',
      targetType: 'user',
      targetId: userId,
      status: 'success',
      metadata: {
        updatedFields: Object.keys(updates),
        role: nextRole,
        status: nextStatus,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      ok: true,
      account: serializeAdminAccount(updated ?? existing),
    });
  });

  router.post('/accounts/:id/regenerate-token', async (c) => {
    const userId = c.req.param('id');
    const adminUser = c.get('adminUser');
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
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 48 * 3600_000);
    await db.insert(activationTokens).values({
      id: crypto.randomUUID(),
      userId,
      tokenHash,
      expiresAt,
      createdAt: now,
    });

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'account.token.regenerate',
      targetType: 'user',
      targetId: userId,
      status: 'success',
      metadata: {
        targetEmail: target.email,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      token: rawToken,
      activationUrl: `${resolveWorkspaceOrigin(c.env)}/activate?token=${encodeURIComponent(rawToken)}`,
      expiresAt: expiresAt.toISOString(),
    });
  });

  router.delete('/accounts/:id/sessions', async (c) => {
    const userId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const target = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .get();
    if (!target) {
      return c.json({ error: 'Conta não encontrada.' }, 404);
    }

    const existingSessions = await db
      .select({ id: ssoSessions.id })
      .from(ssoSessions)
      .where(eq(ssoSessions.userId, userId))
      .all();
    await db.delete(ssoSessions).where(eq(ssoSessions.userId, userId));

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'account.sessions.revoke',
      targetType: 'user',
      targetId: userId,
      status: 'success',
      metadata: {
        targetEmail: target.email,
        revokedSessions: existingSessions.length,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      ok: true,
      revokedSessions: existingSessions.length,
    });
  });

  router.get('/oidc-clients', async (c) => {
    const db = createDb(c.env.DB);
    const [clients, signingKeys] = await Promise.all([
      db
        .select({
          id: oidcClients.id,
          name: oidcClients.name,
          redirectUrisJson: oidcClients.redirectUrisJson,
          createdBy: oidcClients.createdBy,
          createdAt: oidcClients.createdAt,
        })
        .from(oidcClients)
        .orderBy(desc(oidcClients.createdAt))
        .all(),
      db
        .select({
          kid: oidcSigningKeys.kid,
          alg: oidcSigningKeys.alg,
          createdAt: oidcSigningKeys.createdAt,
        })
        .from(oidcSigningKeys)
        .orderBy(desc(oidcSigningKeys.createdAt))
        .all(),
    ]);

    const issuer = resolveWorkspaceOrigin(c.env);

    return c.json({
      clients: clients.map((item) => ({
        id: item.id,
        name: item.name,
        redirectUris: JSON.parse(item.redirectUrisJson) as string[],
        createdBy: item.createdBy,
        createdAt: item.createdAt.toISOString(),
      })),
      signingKeys: signingKeys.map((item) => ({
        kid: item.kid,
        alg: item.alg,
        createdAt: item.createdAt.toISOString(),
      })),
      discovery: {
        issuer,
        configurationUrl: `${issuer}/.well-known/openid-configuration`,
        authorizationEndpoint: `${issuer}/oauth/authorize`,
        tokenEndpoint: `${issuer}/oauth/token`,
        userinfoEndpoint: `${issuer}/oauth/userinfo`,
        jwksUri: `${issuer}/.well-known/jwks.json`,
      },
    });
  });

  router.post('/oidc-clients', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createClientSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para aplicação SSO.', issues: parsed.error.issues },
        400,
      );
    }

    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const clientId = `inova_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const clientSecret = generateOpaqueToken(32);
    const clientSecretHash = await sha256Hex(clientSecret);
    const now = new Date();

    await db.insert(oidcClients).values({
      id: clientId,
      name: parsed.data.name,
      clientSecretHash,
      redirectUrisJson: JSON.stringify(parsed.data.redirectUris),
      createdBy: adminUser.id,
      createdAt: now,
    });

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'oidc.client.create',
      targetType: 'oidc_client',
      targetId: clientId,
      status: 'success',
      metadata: {
        name: parsed.data.name,
        redirectUris: parsed.data.redirectUris,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json(
      {
        client: {
          id: clientId,
          name: parsed.data.name,
          redirectUris: parsed.data.redirectUris,
          createdBy: adminUser.id,
          createdAt: now.toISOString(),
        },
        clientSecret,
      },
      201,
    );
  });

  router.delete('/oidc-clients/:id', async (c) => {
    const clientId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select({ id: oidcClients.id, name: oidcClients.name })
      .from(oidcClients)
      .where(eq(oidcClients.id, clientId))
      .get();
    if (!existing) {
      return c.json({ error: 'Cliente OIDC não encontrado.' }, 404);
    }

    await db.delete(oidcClients).where(eq(oidcClients.id, clientId));

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'oidc.client.delete',
      targetType: 'oidc_client',
      targetId: clientId,
      status: 'success',
      metadata: {
        name: existing.name,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  return router;
}
