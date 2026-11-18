import { and, desc, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import {
  createPasskeyAuthOptions,
  createPasskeyRegistrationOptions,
  generateOidcSigningKeyPair,
  generateOpaqueToken,
  hashPassword,
  resolvePasskeyRpId,
  sha256Hex,
  signOidcIdToken,
  verifyPasskeyAuth,
  verifyPasskeyRegistration,
  verifyPassword,
  verifyPkceS256,
} from '@inovamail/auth';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@inovamail/auth';
import {
  activationTokens,
  authChallenges,
  createDb,
  oidcAccessTokens,
  oidcAuthCodes,
  oidcClients,
  oidcSigningKeys,
  passkeys,
  recordAuditLog,
  ssoSessions,
  users,
} from '@inovamail/db';
import type { AppDb } from '@inovamail/db';
import { ensureProvisionedUser, getRequestAuditContext } from './provisioning.ts';
import type { HonoAppContext, WorkerEnv } from './types.ts';

const SSO_SESSION_COOKIE = 'inova_sso_session';
const WEBAUTHN_REG_COOKIE = 'inova_webauthn_reg';
const WEBAUTHN_AUTH_COOKIE = 'inova_webauthn_auth';

const passwordSchema = z.object({
  password: z.string().min(8).max(200),
});

const activationCompleteSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(8).max(200),
});

const loginPasswordSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
});

const registerOptionsSchema = z.object({
  promotion: z.boolean().optional(),
});

const registerVerifySchema = z.object({
  name: z.string().min(1).max(80).optional(),
  credential: z.custom<RegistrationResponseJSON>((val) =>
    Boolean(val && typeof val === 'object' && 'id' in val && 'response' in val),
  ),
});

const renamePasskeySchema = z.object({
  name: z.string().min(1).max(80),
});

const loginVerifySchema = z.object({
  credential: z.custom<AuthenticationResponseJSON>((val) =>
    Boolean(val && typeof val === 'object' && 'id' in val && 'response' in val),
  ),
});

function isHttpsRequest(requestUrl: string): boolean {
  return new URL(requestUrl).protocol === 'https:';
}

async function createSsoSessionCookie(options: {
  env: WorkerEnv;
  userId: string;
  requestUrl: string;
}): Promise<string> {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const db = createDb(options.env.DB);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 86_400_000);
  await db.insert(ssoSessions).values({
    id: crypto.randomUUID(),
    userId: options.userId,
    tokenHash,
    expiresAt,
    createdAt: now,
  });
  return rawToken;
}

async function resolveSsoSessionUser(env: WorkerEnv, rawCookie: string | undefined) {
  if (!rawCookie) return null;
  const tokenHash = await sha256Hex(rawCookie);
  const db = createDb(env.DB);
  const row = await db
    .select({
      sessionId: ssoSessions.id,
      expiresAt: ssoSessions.expiresAt,
      user: users,
    })
    .from(ssoSessions)
    .innerJoin(users, eq(ssoSessions.userId, users.id))
    .where(eq(ssoSessions.tokenHash, tokenHash))
    .get();

  if (!row || row.expiresAt.getTime() <= Date.now() || row.user.status !== 'active') {
    return null;
  }
  return row.user;
}

async function ensureActiveOidcKey(env: WorkerEnv) {
  const db = createDb(env.DB);
  const existing = await db
    .select()
    .from(oidcSigningKeys)
    .orderBy(desc(oidcSigningKeys.createdAt))
    .all();
  const first = existing[0];
  if (first) {
    return first;
  }
  const generated = await generateOidcSigningKeyPair();
  await db.insert(oidcSigningKeys).values({
    kid: generated.kid,
    alg: generated.alg,
    publicJwkJson: generated.publicJwkJson,
    privateJwkJson: generated.privateJwkJson,
    createdAt: new Date(),
  });
  return {
    ...generated,
    createdAt: new Date(),
  };
}

async function issueRegistrationOptionsForUser(options: {
  env: WorkerEnv;
  user: typeof users.$inferSelect;
  requestUrl: string;
  promotion?: boolean;
}) {
  const db = createDb(options.env.DB);
  const url = new URL(options.requestUrl);
  const rpId = resolvePasskeyRpId(url.hostname, options.env.ALLOWED_EMAIL_DOMAIN);
  const existing = await db
    .select()
    .from(passkeys)
    .where(eq(passkeys.userId, options.user.id))
    .all();

  const regOptions = await createPasskeyRegistrationOptions({
    rpId,
    rpName: 'Inova Mail',
    userId: options.user.id,
    userEmail: options.user.email,
    userDisplayName: options.user.name,
    promotion: options.promotion,
    existingCredentials: existing.map((item) => ({
      id: item.id,
      transports: JSON.parse(item.transportsJson) as string[],
    })),
  });

  const challengeId = crypto.randomUUID();
  await db.insert(authChallenges).values({
    id: challengeId,
    userId: options.user.id,
    kind: 'webauthn_reg',
    challenge: regOptions.challenge,
    expectedUv: 'preferred',
    expiresAt: new Date(Date.now() + 5 * 60_000),
  });

  return { regOptions, challengeId };
}

async function completeRegistrationForUser(options: {
  env: WorkerEnv;
  user: typeof users.$inferSelect;
  requestUrl: string;
  headers?: Headers;
  challengeId: string | undefined;
  credential: RegistrationResponseJSON;
  name?: string;
}) {
  if (!options.challengeId) {
    return { ok: false as const, status: 400 as const, error: 'Desafio WebAuthn ausente.' };
  }
  const db = createDb(options.env.DB);
  const challengeRow = await db
    .select()
    .from(authChallenges)
    .where(
      and(
        eq(authChallenges.id, options.challengeId),
        eq(authChallenges.userId, options.user.id),
        eq(authChallenges.kind, 'webauthn_reg'),
      ),
    )
    .get();

  await db.delete(authChallenges).where(eq(authChallenges.id, options.challengeId));

  if (!challengeRow || challengeRow.expiresAt.getTime() <= Date.now()) {
    return { ok: false as const, status: 400 as const, error: 'Desafio WebAuthn expirado.' };
  }

  const url = new URL(options.requestUrl);
  const expectedRpId = resolvePasskeyRpId(url.hostname, options.env.ALLOWED_EMAIL_DOMAIN);
  const verified = await verifyPasskeyRegistration({
    response: options.credential,
    expectedChallenge: challengeRow.challenge,
    expectedOrigin: url.origin,
    expectedRpId,
  });

  if (!verified.verified) {
    return { ok: false as const, status: 400 as const, error: 'Falha ao validar chave de acesso.' };
  }

  const existing = await db
    .select({ id: passkeys.id })
    .from(passkeys)
    .where(eq(passkeys.id, verified.credentialId))
    .get();
  if (existing) {
    return { ok: false as const, status: 409 as const, error: 'Chave de acesso já cadastrada.' };
  }

  const now = new Date();
  const label = options.name?.trim() || 'Chave de acesso';
  await db.insert(passkeys).values({
    id: verified.credentialId,
    userId: options.user.id,
    name: label,
    publicKey: verified.publicKeyBase64Url,
    counter: verified.counter,
    deviceType: verified.deviceType,
    backedUp: verified.backedUp,
    transportsJson: JSON.stringify(verified.transports),
    aaguid: verified.aaguid,
    createdAt: now,
  });

  await recordAuditLog(db, {
    actorUserId: options.user.id,
    actorEmail: options.user.email,
    action: 'security.passkey.registered',
    targetType: 'passkey',
    targetId: verified.credentialId,
    status: 'success',
    metadata: {
      name: label,
      deviceType: verified.deviceType,
      backedUp: verified.backedUp,
    },
    ...(options.headers ? getRequestAuditContext(options.headers) : {}),
  });

  return {
    ok: true as const,
    passkey: {
      id: verified.credentialId,
      name: label,
      deviceType: verified.deviceType,
      backedUp: verified.backedUp,
      createdAt: now.toISOString(),
    },
  };
}

export function createSecurityRoutes() {
  const security = new Hono<HonoAppContext>();

  security.get('/security/passkeys', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    const list = await db
      .select()
      .from(passkeys)
      .where(eq(passkeys.userId, user.id))
      .orderBy(desc(passkeys.createdAt))
      .all();

    return c.json({
      hasPassword: Boolean(user.passwordHash),
      passkeys: list.map((item) => ({
        id: item.id,
        name: item.name,
        deviceType: item.deviceType,
        backedUp: item.backedUp,
        aaguid: item.aaguid,
        lastUsedAt: item.lastUsedAt ? item.lastUsedAt.toISOString() : null,
        createdAt: item.createdAt.toISOString(),
      })),
    });
  });

  security.post('/security/password', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = passwordSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'A senha deve ter pelo menos 8 caracteres.' }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    if (user.status === 'disabled') {
      return c.json({ error: 'Account disabled', code: 'account_disabled' }, 403);
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const db = createDb(c.env.DB);
    const nextStatus = user.status === 'pending' ? 'active' : user.status;
    const updatedRows = await db
      .update(users)
      .set({
        passwordHash,
        status: nextStatus,
        activatedAt: user.activatedAt ?? new Date(),
      })
      .where(and(eq(users.id, user.id), ne(users.status, 'disabled')))
      .returning({ id: users.id });

    if (updatedRows.length === 0) {
      return c.json({ error: 'Account disabled', code: 'account_disabled' }, 403);
    }

    await recordAuditLog(db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'security.password.updated',
      targetType: 'user',
      targetId: user.id,
      status: 'success',
      metadata: { previousAuthConfigured: Boolean(user.passwordHash) },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  security.post('/security/passkeys/register/options', async (c) => {
    const body: unknown = await c.req.json().catch(() => ({}));
    const parsed = registerOptionsSchema.safeParse(body);
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const { regOptions, challengeId } = await issueRegistrationOptionsForUser({
      env: c.env,
      user,
      requestUrl: c.req.url,
      promotion: parsed.success ? parsed.data.promotion : false,
    });

    setCookie(c, WEBAUTHN_REG_COOKIE, challengeId, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c.req.url),
      path: '/',
      maxAge: 300,
    });

    return c.json(regOptions);
  });

  security.post('/security/passkeys/register/verify', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = registerVerifySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Credencial WebAuthn inválida.' }, 400);
    }

    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const challengeId = getCookie(c, WEBAUTHN_REG_COOKIE);
    deleteCookie(c, WEBAUTHN_REG_COOKIE, { path: '/' });

    const outcome = await completeRegistrationForUser({
      env: c.env,
      user,
      requestUrl: c.req.url,
      headers: c.req.raw.headers,
      challengeId,
      credential: parsed.data.credential,
      name: parsed.data.name,
    });

    if (!outcome.ok) {
      return c.json({ error: outcome.error }, outcome.status);
    }
    return c.json({ ok: true, passkey: outcome.passkey }, 201);
  });

  security.patch('/security/passkeys/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = renamePasskeySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Nome inválido.' }, 400);
    }
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const db = createDb(c.env.DB);
    await db
      .update(passkeys)
      .set({ name: parsed.data.name.trim() })
      .where(and(eq(passkeys.id, c.req.param('id')), eq(passkeys.userId, user.id)));

    return c.json({ ok: true });
  });

  security.delete('/security/passkeys/:id', async (c) => {
    const identity = c.get('identity');
    const user = await ensureProvisionedUser(c.env, identity);
    const passkeyId = c.req.param('id');
    const db = createDb(c.env.DB);
    const existing = await db
      .select({ id: passkeys.id, name: passkeys.name })
      .from(passkeys)
      .where(and(eq(passkeys.id, passkeyId), eq(passkeys.userId, user.id)))
      .get();

    await db.delete(passkeys).where(and(eq(passkeys.id, passkeyId), eq(passkeys.userId, user.id)));

    if (existing) {
      await recordAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'security.passkey.deleted',
        targetType: 'passkey',
        targetId: existing.id,
        status: 'success',
        metadata: { name: existing.name },
        ...getRequestAuditContext(c.req.raw.headers),
      });
    }

    return c.json({ ok: true });
  });

  return security;
}

export function createPublicAuthRoutes() {
  const pub = new Hono<HonoAppContext>();

  pub.get('/public/activation/inspect', async (c) => {
    const rawToken = (c.req.query('token') ?? '').trim();
    if (!rawToken) {
      return c.json({ error: 'Token de ativação ausente.' }, 400);
    }
    const tokenHash = await sha256Hex(rawToken);
    const db = createDb(c.env.DB);
    const record = await db
      .select({
        id: activationTokens.id,
        expiresAt: activationTokens.expiresAt,
        usedAt: activationTokens.usedAt,
        user: {
          id: users.id,
          email: users.email,
          name: users.name,
          recoveryEmail: users.recoveryEmail,
          status: users.status,
        },
      })
      .from(activationTokens)
      .innerJoin(users, eq(activationTokens.userId, users.id))
      .where(eq(activationTokens.tokenHash, tokenHash))
      .get();

    if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      return c.json({ error: 'Token de ativação inválido ou expirado.' }, 410);
    }

    if (record.user.status === 'disabled') {
      await recordAuditLog(db, {
        actorUserId: record.user.id,
        actorEmail: record.user.email,
        action: 'account.activation.failed',
        targetType: 'activation_token',
        targetId: record.id,
        status: 'failure',
        metadata: { reason: 'account_disabled' },
        ...getRequestAuditContext(c.req.raw.headers),
      });
      return c.json({ error: 'Account disabled' }, 403);
    }

    return c.json({
      email: record.user.email,
      name: record.user.name,
      recoveryEmail: record.user.recoveryEmail,
      expiresAt: record.expiresAt.toISOString(),
    });
  });

  pub.post('/public/activation/complete', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = activationCompleteSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Informe uma senha com pelo menos 8 caracteres.' }, 400);
    }

    const tokenHash = await sha256Hex(parsed.data.token.trim());
    const db = createDb(c.env.DB);
    const record = await db
      .select({
        id: activationTokens.id,
        userId: activationTokens.userId,
        expiresAt: activationTokens.expiresAt,
        usedAt: activationTokens.usedAt,
        userEmail: users.email,
        userStatus: users.status,
      })
      .from(activationTokens)
      .innerJoin(users, eq(activationTokens.userId, users.id))
      .where(eq(activationTokens.tokenHash, tokenHash))
      .get();

    if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      const reason = !record
        ? 'token_not_found'
        : record.usedAt
          ? 'token_already_used'
          : 'token_expired';
      await recordAuditLog(db, {
        actorUserId: record?.userId ?? null,
        actorEmail: record?.userEmail ?? null,
        action: 'sso.activation.failed',
        targetType: 'activation_token',
        targetId: record?.id ?? null,
        status: 'failure',
        metadata: { reason },
        ...getRequestAuditContext(c.req.raw.headers),
      });
      return c.json({ error: 'Token de ativação inválido ou expirado.' }, 410);
    }

    if (record.userStatus === 'disabled') {
      await recordAuditLog(db, {
        actorUserId: record.userId,
        actorEmail: record.userEmail,
        action: 'account.activation.failed',
        targetType: 'activation_token',
        targetId: record.id,
        status: 'failure',
        metadata: { reason: 'account_disabled' },
        ...getRequestAuditContext(c.req.raw.headers),
      });
      return c.json({ error: 'Account disabled' }, 403);
    }

    const now = new Date();
    const passwordHash = await hashPassword(parsed.data.password);
    const updatedUserRows = await db
      .update(users)
      .set({
        passwordHash,
        status: 'active',
        activatedAt: now,
      })
      .where(and(eq(users.id, record.userId), ne(users.status, 'disabled')))
      .returning({ id: users.id });

    if (updatedUserRows.length === 0) {
      await recordAuditLog(db, {
        actorUserId: record.userId,
        actorEmail: record.userEmail,
        action: 'account.activation.failed',
        targetType: 'activation_token',
        targetId: record.id,
        status: 'failure',
        metadata: { reason: 'account_disabled' },
        ...getRequestAuditContext(c.req.raw.headers),
      });
      return c.json({ error: 'Account disabled' }, 403);
    }

    await db
      .update(activationTokens)
      .set({ usedAt: now })
      .where(eq(activationTokens.id, record.id));

    const sessionToken = await createSsoSessionCookie({
      env: c.env,
      userId: record.userId,
      requestUrl: c.req.url,
    });
    setCookie(c, SSO_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c.req.url),
      path: '/',
      maxAge: 7 * 86_400,
    });

    const activatedUser = await db.select().from(users).where(eq(users.id, record.userId)).get();
    await recordAuditLog(db, {
      actorUserId: record.userId,
      actorEmail: activatedUser?.email ?? null,
      action: 'sso.activation.complete',
      targetType: 'user',
      targetId: record.userId,
      status: 'success',
      metadata: { activationRecordId: record.id },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      ok: true,
      user: activatedUser
        ? { id: activatedUser.id, email: activatedUser.email, name: activatedUser.name }
        : null,
    });
  });

  pub.post('/public/passkeys/register/options', async (c) => {
    const user = await resolveSsoSessionUser(c.env, getCookie(c, SSO_SESSION_COOKIE));
    if (!user) {
      return c.json({ error: 'Sessão SSO necessária para cadastrar chave de acesso.' }, 401);
    }
    const { regOptions, challengeId } = await issueRegistrationOptionsForUser({
      env: c.env,
      user,
      requestUrl: c.req.url,
      promotion: true,
    });
    setCookie(c, WEBAUTHN_REG_COOKIE, challengeId, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c.req.url),
      path: '/',
      maxAge: 300,
    });
    return c.json(regOptions);
  });

  pub.post('/public/passkeys/register/verify', async (c) => {
    const user = await resolveSsoSessionUser(c.env, getCookie(c, SSO_SESSION_COOKIE));
    if (!user) {
      return c.json({ error: 'Sessão SSO expirada.' }, 401);
    }
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = registerVerifySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Credencial WebAuthn inválida.' }, 400);
    }

    const challengeId = getCookie(c, WEBAUTHN_REG_COOKIE);
    deleteCookie(c, WEBAUTHN_REG_COOKIE, { path: '/' });
    const outcome = await completeRegistrationForUser({
      env: c.env,
      user,
      requestUrl: c.req.url,
      headers: c.req.raw.headers,
      challengeId,
      credential: parsed.data.credential,
      name: parsed.data.name,
    });

    if (!outcome.ok) {
      return c.json({ error: outcome.error }, outcome.status);
    }
    return c.json({ ok: true, passkey: outcome.passkey }, 201);
  });

  pub.get('/public/session', async (c) => {
    const user = await resolveSsoSessionUser(c.env, getCookie(c, SSO_SESSION_COOKIE));
    if (!user) {
      return c.json({ authenticated: false, user: null });
    }
    return c.json({
      authenticated: true,
      user: { id: user.id, email: user.email, name: user.name },
    });
  });

  pub.post('/public/login/password', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = loginPasswordSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Informe e-mail e senha.' }, 400);
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const db = createDb(c.env.DB);
    const user = await db.select().from(users).where(eq(users.email, normalizedEmail)).get();

    if (!user || !user.passwordHash || user.status !== 'active') {
      const reason = !user
        ? 'user_not_found'
        : user.status !== 'active'
          ? 'account_not_active'
          : 'password_not_configured';
      await recordAuditLog(db, {
        actorUserId: user?.id ?? null,
        actorEmail: normalizedEmail,
        action: 'sso.login.password',
        targetType: 'user',
        targetId: user?.id ?? null,
        status: 'failure',
        metadata: { reason },
        ...getRequestAuditContext(c.req.raw.headers),
      });
      return c.json({ error: 'E-mail ou senha inválidos, ou conta ainda não ativada.' }, 401);
    }

    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid) {
      await recordAuditLog(db, {
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'sso.login.password',
        targetType: 'user',
        targetId: user.id,
        status: 'failure',
        metadata: { reason: 'invalid_password' },
        ...getRequestAuditContext(c.req.raw.headers),
      });
      return c.json({ error: 'E-mail ou senha inválidos.' }, 401);
    }

    const sessionToken = await createSsoSessionCookie({
      env: c.env,
      userId: user.id,
      requestUrl: c.req.url,
    });
    setCookie(c, SSO_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c.req.url),
      path: '/',
      maxAge: 7 * 86_400,
    });

    await recordAuditLog(db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'sso.login.password',
      targetType: 'user',
      targetId: user.id,
      status: 'success',
      metadata: { method: 'password' },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      ok: true,
      user: { id: user.id, email: user.email, name: user.name },
    });
  });

  pub.post('/public/webauthn/options', async (c) => {
    const url = new URL(c.req.url);
    const rpId = resolvePasskeyRpId(url.hostname, c.env.ALLOWED_EMAIL_DOMAIN);
    const authOptions = await createPasskeyAuthOptions({
      rpId,
      userVerification: 'preferred',
    });

    const db = createDb(c.env.DB);
    const challengeId = crypto.randomUUID();
    await db.insert(authChallenges).values({
      id: challengeId,
      userId: null,
      kind: 'webauthn_auth',
      challenge: authOptions.challenge,
      expectedUv: 'preferred',
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });

    setCookie(c, WEBAUTHN_AUTH_COOKIE, challengeId, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c.req.url),
      path: '/',
      maxAge: 300,
    });

    return c.json(authOptions);
  });

  pub.post('/public/webauthn/verify', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = loginVerifySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Resposta WebAuthn inválida.' }, 400);
    }

    const db = createDb(c.env.DB);
    const auditCtx = getRequestAuditContext(c.req.raw.headers);
    const passkeyId = parsed.data.credential.id;
    const challengeId = getCookie(c, WEBAUTHN_AUTH_COOKIE);
    deleteCookie(c, WEBAUTHN_AUTH_COOKIE, { path: '/' });
    if (!challengeId) {
      await recordAuditLog(db, {
        action: 'sso.login.passkey',
        targetType: 'passkey',
        targetId: passkeyId,
        status: 'failure',
        metadata: { reason: 'missing_challenge' },
        ...auditCtx,
      });
      return c.json({ error: 'Desafio de login ausente ou expirado.' }, 400);
    }

    const challengeRow = await db
      .select()
      .from(authChallenges)
      .where(and(eq(authChallenges.id, challengeId), eq(authChallenges.kind, 'webauthn_auth')))
      .get();
    await db.delete(authChallenges).where(eq(authChallenges.id, challengeId));

    if (!challengeRow || challengeRow.expiresAt.getTime() <= Date.now()) {
      await recordAuditLog(db, {
        action: 'sso.login.passkey',
        targetType: 'passkey',
        targetId: passkeyId,
        status: 'failure',
        metadata: { reason: !challengeRow ? 'challenge_not_found' : 'challenge_expired' },
        ...auditCtx,
      });
      return c.json({ error: 'Desafio de login expirado.' }, 400);
    }

    const credRow = await db
      .select({
        passkey: passkeys,
        user: users,
      })
      .from(passkeys)
      .innerJoin(users, eq(passkeys.userId, users.id))
      .where(eq(passkeys.id, passkeyId))
      .get();

    if (!credRow) {
      await recordAuditLog(db, {
        action: 'sso.login.passkey',
        targetType: 'passkey',
        targetId: passkeyId,
        status: 'failure',
        metadata: { reason: 'credential_not_found' },
        ...auditCtx,
      });
      return c.json(
        { error: 'Chave de acesso não encontrada.', code: 'credential_not_found' },
        404,
      );
    }
    if (credRow.user.status !== 'active') {
      await recordAuditLog(db, {
        actorUserId: credRow.user.id,
        actorEmail: credRow.user.email,
        action: 'sso.login.passkey',
        targetType: 'passkey',
        targetId: credRow.passkey.id,
        status: 'failure',
        metadata: { reason: 'account_not_active' },
        ...auditCtx,
      });
      return c.json({ error: 'Conta desativada ou pendente de ativação.' }, 403);
    }

    const url = new URL(c.req.url);
    const expectedRpId = resolvePasskeyRpId(url.hostname, c.env.ALLOWED_EMAIL_DOMAIN);
    const verification = await verifyPasskeyAuth({
      response: parsed.data.credential,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: url.origin,
      expectedRpId,
      expectedUv: challengeRow.expectedUv,
      storedCredential: {
        id: credRow.passkey.id,
        publicKey: credRow.passkey.publicKey,
        counter: credRow.passkey.counter,
        transports: JSON.parse(credRow.passkey.transportsJson) as string[],
      },
    });

    if (!verification.verified) {
      await recordAuditLog(db, {
        actorUserId: credRow.user.id,
        actorEmail: credRow.user.email,
        action: 'sso.login.passkey',
        targetType: 'passkey',
        targetId: credRow.passkey.id,
        status: 'failure',
        metadata: { reason: 'verification_failed' },
        ...auditCtx,
      });
      return c.json({ error: 'Falha ao verificar assinatura da chave de acesso.' }, 401);
    }

    await db
      .update(passkeys)
      .set({
        counter: verification.authenticationInfo.newCounter,
        lastUsedAt: new Date(),
      })
      .where(eq(passkeys.id, credRow.passkey.id));

    const sessionToken = await createSsoSessionCookie({
      env: c.env,
      userId: credRow.user.id,
      requestUrl: c.req.url,
    });
    setCookie(c, SSO_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c.req.url),
      path: '/',
      maxAge: 7 * 86_400,
    });

    await recordAuditLog(db, {
      actorUserId: credRow.user.id,
      actorEmail: credRow.user.email,
      action: 'sso.login.passkey',
      targetType: 'passkey',
      targetId: credRow.passkey.id,
      status: 'success',
      metadata: { method: 'passkey', passkeyName: credRow.passkey.name },
      ...auditCtx,
    });

    return c.json({
      ok: true,
      user: { id: credRow.user.id, email: credRow.user.email, name: credRow.user.name },
    });
  });

  pub.post('/public/logout', async (c) => {
    const rawCookie = getCookie(c, SSO_SESSION_COOKIE);
    if (rawCookie) {
      const tokenHash = await sha256Hex(rawCookie);
      const db = createDb(c.env.DB);
      await db.delete(ssoSessions).where(eq(ssoSessions.tokenHash, tokenHash));
    }
    deleteCookie(c, SSO_SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  return pub;
}

async function recordOidcTokenFailure(options: {
  db: AppDb;
  headers: Headers;
  clientId: string | null;
  reason: string;
  actorUserId?: string | null;
  actorEmail?: string | null;
}) {
  await recordAuditLog(options.db, {
    actorUserId: options.actorUserId ?? null,
    actorEmail: options.actorEmail ?? null,
    action: 'oidc.token.failed',
    targetType: 'oidc_client',
    targetId: options.clientId,
    status: 'failure',
    metadata: {
      reason: options.reason,
      clientId: options.clientId,
    },
    ...getRequestAuditContext(options.headers),
  });
}

export function createOidcProviderRoutes() {
  const oidc = new Hono<HonoAppContext>();

  oidc.get('/.well-known/openid-configuration', (c) => {
    const origin = new URL(c.req.url).origin;
    return c.json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      userinfo_endpoint: `${origin}/oauth/userinfo`,
      jwks_uri: `${origin}/.well-known/jwks.json`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      scopes_supported: ['openid', 'email', 'profile'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
      claims_supported: ['sub', 'email', 'email_verified', 'name'],
      code_challenge_methods_supported: ['S256'],
    });
  });

  oidc.get('/.well-known/jwks.json', async (c) => {
    const keyRecord = await ensureActiveOidcKey(c.env);
    const db = createDb(c.env.DB);
    const allKeys = await db.select().from(oidcSigningKeys).all();
    const keys =
      allKeys.length > 0
        ? allKeys.map((item) => JSON.parse(item.publicJwkJson) as Record<string, unknown>)
        : [JSON.parse(keyRecord.publicJwkJson) as Record<string, unknown>];
    return c.json({ keys });
  });

  oidc.get('/oauth/authorize', async (c) => {
    const url = new URL(c.req.url);
    const clientId = url.searchParams.get('client_id') ?? '';
    const redirectUri = url.searchParams.get('redirect_uri') ?? '';
    const responseType = url.searchParams.get('response_type') ?? '';
    const scope = url.searchParams.get('scope') ?? 'openid email profile';
    const state = url.searchParams.get('state');
    const nonce = url.searchParams.get('nonce');
    const codeChallenge = url.searchParams.get('code_challenge');
    const codeChallengeMethod = url.searchParams.get('code_challenge_method');
    const prompt = url.searchParams.get('prompt');

    if (responseType !== 'code' || !clientId || !redirectUri) {
      return c.json({ error: 'invalid_request' }, 400);
    }

    const db = createDb(c.env.DB);
    const client = await db.select().from(oidcClients).where(eq(oidcClients.id, clientId)).get();
    if (!client) {
      return c.json({ error: 'unauthorized_client' }, 400);
    }

    const allowedRedirects = JSON.parse(client.redirectUrisJson) as string[];
    if (!allowedRedirects.includes(redirectUri)) {
      return c.json({ error: 'invalid_redirect_uri' }, 400);
    }

    const user = await resolveSsoSessionUser(c.env, getCookie(c, SSO_SESSION_COOKIE));
    if (!user || prompt === 'login') {
      const returnTo = `${url.pathname}${url.search}`;
      return c.redirect(
        `/sso/login?returnTo=${encodeURIComponent(returnTo)}&app=${encodeURIComponent(client.name)}`,
      );
    }

    const rawCode = generateOpaqueToken(32);
    const codeHash = await sha256Hex(rawCode);
    await db.insert(oidcAuthCodes).values({
      codeHash,
      clientId: client.id,
      userId: user.id,
      redirectUri,
      scope,
      nonce,
      codeChallenge,
      codeChallengeMethod,
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });

    const target = new URL(redirectUri);
    target.searchParams.set('code', rawCode);
    if (state) {
      target.searchParams.set('state', state);
    }
    return c.redirect(target.toString());
  });

  oidc.post('/oauth/token', async (c) => {
    const contentType = c.req.header('content-type') ?? '';
    const params: Record<string, string> = {};
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const text = await c.req.text();
      const form = new URLSearchParams(text);
      for (const [k, v] of form.entries()) {
        params[k] = v;
      }
    } else {
      const json = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      for (const [k, v] of Object.entries(json)) {
        if (typeof v === 'string') params[k] = v;
      }
    }

    let clientId = params.client_id ?? '';
    let clientSecret = params.client_secret ?? '';
    const authHeader = c.req.header('authorization') ?? '';
    if (authHeader.startsWith('Basic ')) {
      const decoded = atob(authHeader.slice(6).trim());
      const colonIdx = decoded.indexOf(':');
      if (colonIdx > 0) {
        clientId = decodeURIComponent(decoded.slice(0, colonIdx));
        clientSecret = decodeURIComponent(decoded.slice(colonIdx + 1));
      }
    }

    const db = createDb(c.env.DB);
    if (params.grant_type !== 'authorization_code' || !params.code || !clientId || !clientSecret) {
      await recordOidcTokenFailure({
        db,
        headers: c.req.raw.headers,
        clientId: clientId || null,
        reason: 'invalid_request',
      });
      return c.json({ error: 'invalid_request' }, 400);
    }

    const client = await db.select().from(oidcClients).where(eq(oidcClients.id, clientId)).get();
    const secretHash = await sha256Hex(clientSecret);
    if (!client || client.clientSecretHash !== secretHash) {
      await recordOidcTokenFailure({
        db,
        headers: c.req.raw.headers,
        clientId,
        reason: 'invalid_client',
      });
      return c.json({ error: 'invalid_client' }, 401);
    }

    const codeHash = await sha256Hex(params.code);
    const authCode = await db
      .select()
      .from(oidcAuthCodes)
      .where(eq(oidcAuthCodes.codeHash, codeHash))
      .get();

    if (
      !authCode ||
      authCode.clientId !== client.id ||
      authCode.usedAt ||
      authCode.expiresAt.getTime() <= Date.now()
    ) {
      const reason = !authCode
        ? 'code_not_found'
        : authCode.clientId !== client.id
          ? 'client_mismatch'
          : authCode.usedAt
            ? 'code_already_used'
            : 'code_expired';
      await recordOidcTokenFailure({
        db,
        headers: c.req.raw.headers,
        clientId: client.id,
        reason,
        actorUserId: authCode?.userId ?? null,
      });
      return c.json({ error: 'invalid_grant' }, 400);
    }

    if (params.redirect_uri && params.redirect_uri !== authCode.redirectUri) {
      await recordOidcTokenFailure({
        db,
        headers: c.req.raw.headers,
        clientId: client.id,
        reason: 'redirect_uri_mismatch',
        actorUserId: authCode.userId,
      });
      return c.json({ error: 'invalid_grant' }, 400);
    }

    if (authCode.codeChallenge) {
      if (!params.code_verifier || authCode.codeChallengeMethod !== 'S256') {
        await recordOidcTokenFailure({
          db,
          headers: c.req.raw.headers,
          clientId: client.id,
          reason: 'pkce_verifier_missing',
          actorUserId: authCode.userId,
        });
        return c.json({ error: 'invalid_grant' }, 400);
      }
      const okPkce = await verifyPkceS256(params.code_verifier, authCode.codeChallenge);
      if (!okPkce) {
        await recordOidcTokenFailure({
          db,
          headers: c.req.raw.headers,
          clientId: client.id,
          reason: 'pkce_verification_failed',
          actorUserId: authCode.userId,
        });
        return c.json({ error: 'invalid_grant' }, 400);
      }
    }

    await db
      .update(oidcAuthCodes)
      .set({ usedAt: new Date() })
      .where(eq(oidcAuthCodes.codeHash, codeHash));

    const user = await db.select().from(users).where(eq(users.id, authCode.userId)).get();
    if (!user || user.status !== 'active') {
      await recordOidcTokenFailure({
        db,
        headers: c.req.raw.headers,
        clientId: client.id,
        reason: !user ? 'user_not_found' : 'account_not_active',
        actorUserId: user?.id ?? authCode.userId,
        actorEmail: user?.email ?? null,
      });
      return c.json({ error: 'invalid_grant' }, 400);
    }

    const origin = new URL(c.req.url).origin;
    const keyRecord = await ensureActiveOidcKey(c.env);
    const idToken = await signOidcIdToken({
      keyRecord,
      issuer: origin,
      subject: user.id,
      audience: client.id,
      email: user.email,
      name: user.name,
      nonce: authCode.nonce,
    });

    const rawAccessToken = generateOpaqueToken(32);
    const accessTokenHash = await sha256Hex(rawAccessToken);
    await db.insert(oidcAccessTokens).values({
      tokenHash: accessTokenHash,
      userId: user.id,
      clientId: client.id,
      scope: authCode.scope,
      expiresAt: new Date(Date.now() + 3600_000),
    });

    await recordAuditLog(db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'oidc.token.issued',
      targetType: 'oidc_client',
      targetId: client.id,
      status: 'success',
      metadata: {
        clientId: client.id,
        clientName: client.name,
        scope: authCode.scope,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      access_token: rawAccessToken,
      token_type: 'Bearer',
      expires_in: 3600,
      id_token: idToken,
      scope: authCode.scope,
    });
  });

  const handleUserInfo = async (c: {
    req: { header: (name: string) => string | undefined };
    env: WorkerEnv;
    json: (data: unknown, status?: number) => Response;
  }) => {
    const authHeader = c.req.header('authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      return c.json({ error: 'invalid_token' }, 401);
    }
    const rawToken = authHeader.slice(7).trim();
    const tokenHash = await sha256Hex(rawToken);
    const db = createDb(c.env.DB);
    const row = await db
      .select({
        expiresAt: oidcAccessTokens.expiresAt,
        user: users,
      })
      .from(oidcAccessTokens)
      .innerJoin(users, eq(oidcAccessTokens.userId, users.id))
      .where(eq(oidcAccessTokens.tokenHash, tokenHash))
      .get();

    if (!row || row.expiresAt.getTime() <= Date.now() || row.user.status !== 'active') {
      return c.json({ error: 'invalid_token' }, 401);
    }

    return c.json({
      sub: row.user.id,
      email: row.user.email,
      email_verified: true,
      name: row.user.name,
    });
  };

  oidc.get('/oauth/userinfo', async (c) => handleUserInfo(c));
  oidc.post('/oauth/userinfo', async (c) => handleUserInfo(c));

  return oidc;
}
