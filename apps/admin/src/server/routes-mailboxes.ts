import { and, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { createDb, mailboxMembers, mailboxes, recordAuditLog, users } from '@inovamail/db';
import { getRequestAuditContext } from './authMiddleware.ts';
import type { HonoAppContext } from './types.ts';

const memberEntrySchema = z.object({
  userId: z.string().min(1),
  permission: z.enum(['owner', 'editor', 'viewer']).default('editor'),
});

const createSharedMailboxSchema = z.object({
  address: z.string().trim().email().max(200),
  displayName: z.string().trim().min(1).max(120),
  members: z.array(memberEntrySchema).max(50).optional(),
});

const patchSharedMailboxSchema = z.object({
  address: z.string().trim().email().max(200).optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
});

const patchMemberSchema = z.object({
  permission: z.enum(['owner', 'editor', 'viewer']),
});

export function createMailboxesRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/shared-mailboxes', async (c) => {
    const db = createDb(c.env.DB);
    const sharedList = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.type, 'shared'))
      .orderBy(desc(mailboxes.createdAt))
      .all();

    const mailboxIds = sharedList.map((item) => item.id);
    const memberRows =
      mailboxIds.length > 0
        ? await db
            .select({
              id: mailboxMembers.id,
              mailboxId: mailboxMembers.mailboxId,
              userId: mailboxMembers.userId,
              permission: mailboxMembers.permission,
              email: users.email,
              name: users.name,
            })
            .from(mailboxMembers)
            .innerJoin(users, eq(mailboxMembers.userId, users.id))
            .where(inArray(mailboxMembers.mailboxId, mailboxIds))
            .all()
        : [];

    const membersByMailbox = new Map<
      string,
      Array<{
        id: string;
        userId: string;
        email: string;
        name: string;
        permission: 'owner' | 'editor' | 'viewer';
      }>
    >();
    for (const row of memberRows) {
      const current = membersByMailbox.get(row.mailboxId) ?? [];
      current.push({
        id: row.id,
        userId: row.userId,
        email: row.email,
        name: row.name,
        permission: row.permission,
      });
      membersByMailbox.set(row.mailboxId, current);
    }

    return c.json({
      mailboxes: sharedList.map((item) => ({
        id: item.id,
        address: item.address,
        displayName: item.displayName,
        type: item.type,
        createdAt: item.createdAt.toISOString(),
        members: membersByMailbox.get(item.id) ?? [],
      })),
    });
  });

  router.post('/shared-mailboxes', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createSharedMailboxSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para caixa compartilhada.', issues: parsed.error.issues },
        400,
      );
    }

    const address = parsed.data.address.toLowerCase();
    const expectedSuffix = `@${c.env.ALLOWED_EMAIL_DOMAIN.toLowerCase()}`;
    if (!address.endsWith(expectedSuffix)) {
      return c.json({ error: `O endereço da caixa deve terminar com ${expectedSuffix}.` }, 400);
    }

    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select({ id: mailboxes.id, type: mailboxes.type })
      .from(mailboxes)
      .where(eq(mailboxes.address, address))
      .get();
    if (existing) {
      await recordAuditLog(db, {
        actorUserId: adminUser.id,
        actorEmail: adminUser.email,
        action: 'shared_mailbox.create',
        targetType: 'mailbox',
        targetId: existing.id,
        status: 'failure',
        metadata: {
          address,
          reason: 'address_conflict',
          existingType: existing.type,
        },
        ...getRequestAuditContext(c.req.raw.headers),
      });
      return c.json({ error: 'Já existe uma caixa de e-mail com este endereço.' }, 409);
    }

    const initialMembers = parsed.data.members ?? [];
    const dedupedMembersMap = new Map<string, 'owner' | 'editor' | 'viewer'>();
    for (const member of initialMembers) {
      dedupedMembersMap.set(member.userId, member.permission);
    }

    const foundUserMap = new Map<string, { id: string; email: string; name: string }>();
    if (dedupedMembersMap.size > 0) {
      const requestedUserIds = [...dedupedMembersMap.keys()];
      const foundUsers = await db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(inArray(users.id, requestedUserIds))
        .all();
      for (const foundUser of foundUsers) {
        foundUserMap.set(foundUser.id, foundUser);
      }
      for (const userId of requestedUserIds) {
        if (!foundUserMap.has(userId)) {
          return c.json({ error: `Usuário ${userId} não encontrado.` }, 400);
        }
      }
    }

    const mailboxId = crypto.randomUUID();
    const now = new Date();
    const nowMs = now.getTime();
    const createdMembers: Array<{
      id: string;
      userId: string;
      email: string;
      name: string;
      permission: 'owner' | 'editor' | 'viewer';
    }> = [];

    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare(
        'INSERT INTO mailboxes (id, address, display_name, type, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(mailboxId, address, parsed.data.displayName, 'shared', nowMs),
    ];

    for (const [userId, permission] of dedupedMembersMap.entries()) {
      const memberId = crypto.randomUUID();
      const targetUser = foundUserMap.get(userId);
      if (targetUser) {
        createdMembers.push({
          id: memberId,
          userId: targetUser.id,
          email: targetUser.email,
          name: targetUser.name,
          permission,
        });
      }
      statements.push(
        c.env.DB.prepare(
          'INSERT INTO mailbox_members (id, mailbox_id, user_id, permission) VALUES (?, ?, ?, ?) ON CONFLICT (mailbox_id, user_id) DO UPDATE SET permission = excluded.permission',
        ).bind(memberId, mailboxId, userId, permission),
      );
    }

    await c.env.DB.batch(statements);

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'shared_mailbox.create',
      targetType: 'mailbox',
      targetId: mailboxId,
      status: 'success',
      metadata: {
        address,
        displayName: parsed.data.displayName,
        memberCount: createdMembers.length,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json(
      {
        mailbox: {
          id: mailboxId,
          address,
          displayName: parsed.data.displayName,
          type: 'shared' as const,
          createdAt: now.toISOString(),
          members: createdMembers,
        },
      },
      201,
    );
  });

  router.patch('/shared-mailboxes/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchSharedMailboxSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const mailboxId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(mailboxes)
      .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.type, 'shared')))
      .get();
    if (!existing) {
      return c.json({ error: 'Caixa compartilhada não encontrada.' }, 404);
    }

    const updates: Partial<typeof mailboxes.$inferInsert> = {};
    if (parsed.data.displayName !== undefined) {
      updates.displayName = parsed.data.displayName;
    }
    if (parsed.data.address !== undefined) {
      const nextAddress = parsed.data.address.toLowerCase();
      const expectedSuffix = `@${c.env.ALLOWED_EMAIL_DOMAIN.toLowerCase()}`;
      if (!nextAddress.endsWith(expectedSuffix)) {
        return c.json({ error: `O endereço da caixa deve terminar com ${expectedSuffix}.` }, 400);
      }
      if (nextAddress !== existing.address) {
        const collision = await db
          .select({ id: mailboxes.id })
          .from(mailboxes)
          .where(eq(mailboxes.address, nextAddress))
          .get();
        if (collision) {
          return c.json({ error: 'Já existe uma caixa de e-mail com este endereço.' }, 409);
        }
        updates.address = nextAddress;
      }
    }

    if (Object.keys(updates).length > 0) {
      await db.update(mailboxes).set(updates).where(eq(mailboxes.id, mailboxId));
    }

    const updated = await db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get();

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'shared_mailbox.update',
      targetType: 'mailbox',
      targetId: mailboxId,
      status: 'success',
      metadata: {
        address: updated?.address ?? existing.address,
        displayName: updated?.displayName ?? existing.displayName,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    const resolved = updated ?? existing;
    return c.json({
      mailbox: {
        id: resolved.id,
        address: resolved.address,
        displayName: resolved.displayName,
        type: resolved.type,
        createdAt: resolved.createdAt.toISOString(),
      },
    });
  });

  router.delete('/shared-mailboxes/:id', async (c) => {
    const mailboxId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(mailboxes)
      .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.type, 'shared')))
      .get();
    if (!existing) {
      return c.json({ error: 'Caixa compartilhada não encontrada.' }, 404);
    }

    await db.delete(mailboxes).where(eq(mailboxes.id, mailboxId));

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'shared_mailbox.delete',
      targetType: 'mailbox',
      targetId: mailboxId,
      status: 'success',
      metadata: {
        address: existing.address,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  router.get('/shared-mailboxes/:id/members', async (c) => {
    const mailboxId = c.req.param('id');
    const db = createDb(c.env.DB);
    const existing = await db
      .select({ id: mailboxes.id })
      .from(mailboxes)
      .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.type, 'shared')))
      .get();
    if (!existing) {
      return c.json({ error: 'Caixa compartilhada não encontrada.' }, 404);
    }

    const members = await db
      .select({
        id: mailboxMembers.id,
        userId: mailboxMembers.userId,
        permission: mailboxMembers.permission,
        email: users.email,
        name: users.name,
      })
      .from(mailboxMembers)
      .innerJoin(users, eq(mailboxMembers.userId, users.id))
      .where(eq(mailboxMembers.mailboxId, mailboxId))
      .all();

    return c.json({ members });
  });

  router.post('/shared-mailboxes/:id/members', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = memberEntrySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos para membro.', issues: parsed.error.issues }, 400);
    }

    const mailboxId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const [mailbox, targetUser] = await Promise.all([
      db
        .select({ id: mailboxes.id, address: mailboxes.address })
        .from(mailboxes)
        .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.type, 'shared')))
        .get(),
      db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, parsed.data.userId))
        .get(),
    ]);
    if (!mailbox) {
      return c.json({ error: 'Caixa compartilhada não encontrada.' }, 404);
    }
    if (!targetUser) {
      return c.json({ error: 'Usuário não encontrado.' }, 404);
    }

    const memberId = crypto.randomUUID();
    await db
      .insert(mailboxMembers)
      .values({
        id: memberId,
        mailboxId,
        userId: targetUser.id,
        permission: parsed.data.permission,
      })
      .onConflictDoUpdate({
        target: [mailboxMembers.mailboxId, mailboxMembers.userId],
        set: { permission: parsed.data.permission },
      });

    const saved = await db
      .select({
        id: mailboxMembers.id,
        userId: mailboxMembers.userId,
        permission: mailboxMembers.permission,
      })
      .from(mailboxMembers)
      .where(and(eq(mailboxMembers.mailboxId, mailboxId), eq(mailboxMembers.userId, targetUser.id)))
      .get();

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'shared_mailbox.member.upsert',
      targetType: 'mailbox',
      targetId: mailboxId,
      status: 'success',
      metadata: {
        address: mailbox.address,
        memberUserId: targetUser.id,
        memberEmail: targetUser.email,
        permission: parsed.data.permission,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      member: {
        id: saved?.id ?? memberId,
        userId: targetUser.id,
        email: targetUser.email,
        name: targetUser.name,
        permission: parsed.data.permission,
      },
    });
  });

  router.patch('/shared-mailboxes/:id/members/:userId', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchMemberSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Permissão inválida.', issues: parsed.error.issues }, 400);
    }

    const mailboxId = c.req.param('id');
    const targetUserId = c.req.param('userId');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);

    const mailbox = await db
      .select({ id: mailboxes.id, address: mailboxes.address })
      .from(mailboxes)
      .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.type, 'shared')))
      .get();
    if (!mailbox) {
      return c.json({ error: 'Caixa compartilhada não encontrada.' }, 404);
    }

    const existingMember = await db
      .select({ id: mailboxMembers.id })
      .from(mailboxMembers)
      .where(and(eq(mailboxMembers.mailboxId, mailboxId), eq(mailboxMembers.userId, targetUserId)))
      .get();
    if (!existingMember) {
      return c.json({ error: 'Membro não encontrado na caixa.' }, 404);
    }

    await db
      .update(mailboxMembers)
      .set({ permission: parsed.data.permission })
      .where(eq(mailboxMembers.id, existingMember.id));

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'shared_mailbox.member.update',
      targetType: 'mailbox',
      targetId: mailboxId,
      status: 'success',
      metadata: {
        address: mailbox.address,
        memberUserId: targetUserId,
        permission: parsed.data.permission,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  router.delete('/shared-mailboxes/:id/members/:userId', async (c) => {
    const mailboxId = c.req.param('id');
    const targetUserId = c.req.param('userId');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);

    const mailbox = await db
      .select({ id: mailboxes.id, address: mailboxes.address })
      .from(mailboxes)
      .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.type, 'shared')))
      .get();
    if (!mailbox) {
      return c.json({ error: 'Caixa compartilhada não encontrada.' }, 404);
    }

    const existingMember = await db
      .select({ id: mailboxMembers.id })
      .from(mailboxMembers)
      .where(and(eq(mailboxMembers.mailboxId, mailboxId), eq(mailboxMembers.userId, targetUserId)))
      .get();
    if (!existingMember) {
      return c.json({ error: 'Membro não encontrado na caixa.' }, 404);
    }

    await db.delete(mailboxMembers).where(eq(mailboxMembers.id, existingMember.id));

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'shared_mailbox.member.remove',
      targetType: 'mailbox',
      targetId: mailboxId,
      status: 'success',
      metadata: {
        address: mailbox.address,
        memberUserId: targetUserId,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  return router;
}
