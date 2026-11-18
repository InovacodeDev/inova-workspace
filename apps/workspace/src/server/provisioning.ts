import { eq } from 'drizzle-orm';
import type { AccessIdentity } from '@inovamail/auth';
import { calendars, createDb, userSettings, users } from '@inovamail/db';
import type { WorkerEnv } from './types.ts';

export function serializePublicUser(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    recoveryEmail: user.recoveryEmail,
    role: user.role,
    status: user.status,
    hasPassword: Boolean(user.passwordHash),
    activatedAt: user.activatedAt ? user.activatedAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
  };
}

export function getRequestAuditContext(headers: Headers): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  const cfIp = headers.get('cf-connecting-ip')?.trim() || null;
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
  return {
    ipAddress: cfIp ?? forwarded,
    userAgent: headers.get('user-agent'),
  };
}

export function isLocalDevRequest(env: WorkerEnv, requestUrl: string): boolean {
  const host = new URL(requestUrl).hostname;
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return !env.CF_ACCESS_AUD && env.LOCAL_DEV_AUTH === 'true' && isLocalHost;
}

function deriveDisplayName(email: string): string {
  const localPart = email.split('@')[0] ?? 'usuario';
  return (
    localPart
      .split(/[._-]/)
      .filter(Boolean)
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join(' ') || localPart
  );
}

export async function ensureProvisionedUser(env: WorkerEnv, identity: AccessIdentity) {
  const db = createDb(env.DB);
  const normalizedEmail = identity.email.trim().toLowerCase();
  const existing = await db.select().from(users).where(eq(users.email, normalizedEmail)).get();
  if (existing) {
    if (existing.status === 'disabled') {
      return existing;
    }
    const existingSettings = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, existing.id))
      .get();
    if (!existingSettings) {
      await db.insert(userSettings).values({ userId: existing.id });
    }
    const existingCals = await db
      .select({ id: calendars.id })
      .from(calendars)
      .where(eq(calendars.ownerId, existing.id))
      .limit(1)
      .all();
    if (existingCals.length === 0) {
      await db.insert(calendars).values({
        id: crypto.randomUUID(),
        ownerId: existing.id,
        name: 'Agenda principal',
        tone: 'secondary',
        color: '#0B5BDB',
        visible: true,
      });
    }
    return existing;
  }

  const userId = crypto.randomUUID();
  const mailboxId = crypto.randomUUID();
  const calendarId = crypto.randomUUID();
  const displayName = deriveDisplayName(normalizedEmail);
  const nowMs = Date.now();

  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO users (id, email, name, role, status, created_at) VALUES (?, ?, ?, CASE WHEN EXISTS (SELECT 1 FROM users) THEN 'member' ELSE 'admin' END, ?, ?)",
    ).bind(userId, normalizedEmail, displayName, 'active', nowMs),
    env.DB.prepare('INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)').bind(
      userId,
      nowMs,
    ),
    env.DB.prepare(
      'INSERT INTO mailboxes (id, address, display_name, type, created_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(mailboxId, normalizedEmail, displayName, 'personal', nowMs),
    env.DB.prepare(
      'INSERT INTO mailbox_members (id, mailbox_id, user_id, permission) VALUES (?, ?, ?, ?)',
    ).bind(crypto.randomUUID(), mailboxId, userId, 'owner'),
    env.DB.prepare(
      'INSERT INTO calendars (id, owner_id, name, tone, color, visible, time_zone) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(calendarId, userId, 'Agenda principal', 'secondary', '#0B5BDB', 1, 'America/Sao_Paulo'),
  ]);

  const created = await db.select().from(users).where(eq(users.id, userId)).get();
  if (!created) {
    throw new Error('Failed to provision user');
  }
  return created;
}
