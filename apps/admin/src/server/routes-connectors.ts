import { asc, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  AI_CONNECTOR_MODES,
  AI_CONNECTOR_PROVIDERS,
  AI_CONNECTOR_SCOPES,
  aiConnectors,
  createDb,
  generateAiConnectorSecret,
  kanbanProjectMembers,
  kanbanProjects,
  mailboxes,
  parseConnectorProjectIds,
  parseConnectorScopes,
  recordAuditLog,
  users,
} from '@inovamail/db';
import { getRequestAuditContext, isLocalDevRequest } from './authMiddleware.ts';
import type { HonoAppContext, WorkerEnv } from './types.ts';

const createConnectorSchema = z.object({
  name: z.string().trim().min(1).max(100),
  provider: z.enum(AI_CONNECTOR_PROVIDERS).default('mcp'),
  mode: z.enum(AI_CONNECTOR_MODES).default('global'),
  scopes: z.array(z.enum(AI_CONNECTOR_SCOPES)).min(1),
  projectIds: z.array(z.string().trim().min(1)).max(100).default([]),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
  userId: z.string().trim().min(1).optional(),
  createAiUser: z
    .object({
      name: z.string().trim().min(1).max(120),
      email: z.string().trim().email().max(200),
      projectRole: z.enum(['lead', 'member']).default('member'),
    })
    .optional(),
});

const patchConnectorSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  scopes: z.array(z.enum(AI_CONNECTOR_SCOPES)).min(1).optional(),
  projectIds: z.array(z.string().trim().min(1)).max(100).optional(),
  status: z.enum(['active', 'revoked']).optional(),
});

function resolveKanbanOrigin(env: WorkerEnv, requestUrl: string): string {
  if (isLocalDevRequest(env, requestUrl)) {
    return 'http://localhost:8791';
  }
  if (env.KANBAN_URL && env.KANBAN_URL.trim().length > 0) {
    return env.KANBAN_URL.trim().replace(/\/+$/, '');
  }
  return `https://kanban.${env.ALLOWED_EMAIL_DOMAIN}`;
}

function serializeConnector(
  row: typeof aiConnectors.$inferSelect,
  userSummary: {
    id: string;
    email: string;
    name: string;
    role: 'admin' | 'member';
    status: 'pending' | 'active' | 'disabled';
  } | null,
) {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    mode: row.mode,
    userId: row.userId,
    user: userSummary,
    tokenPrefix: row.tokenPrefix,
    scopes: parseConnectorScopes(row.scopesJson),
    projectIds: parseConnectorProjectIds(row.projectIdsJson),
    status: row.status,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createConnectorsRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/ai-connectors', async (c) => {
    const db = createDb(c.env.DB);
    const [connectorsRows, allUsers, allProjects] = await Promise.all([
      db.select().from(aiConnectors).orderBy(desc(aiConnectors.createdAt)).all(),
      db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          status: users.status,
        })
        .from(users)
        .orderBy(asc(users.name))
        .all(),
      db
        .select({
          id: kanbanProjects.id,
          key: kanbanProjects.key,
          name: kanbanProjects.name,
          boardType: kanbanProjects.boardType,
        })
        .from(kanbanProjects)
        .orderBy(asc(kanbanProjects.name))
        .all(),
    ]);

    const userMap = new Map(allUsers.map((u) => [u.id, u]));
    const kanbanOrigin = resolveKanbanOrigin(c.env, c.req.url);

    return c.json({
      connectors: connectorsRows.map((row) =>
        serializeConnector(row, userMap.get(row.userId) ?? null),
      ),
      projects: allProjects,
      workspaceUsers: allUsers.filter((u) => u.status !== 'disabled'),
      endpoints: {
        mcpUrl: `${kanbanOrigin}/api/v1/mcp`,
        kanbanApiUrl: `${kanbanOrigin}/api/v1`,
      },
    });
  });

  router.post('/ai-connectors', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = createConnectorSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Dados inválidos para conector de IA.', issues: parsed.error.issues },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const adminUser = c.get('adminUser');
    const uniqueScopes = Array.from(new Set(parsed.data.scopes));
    const uniqueProjectIds = Array.from(new Set(parsed.data.projectIds));

    if (uniqueProjectIds.length > 0) {
      const matchedProjects = await db
        .select({ id: kanbanProjects.id })
        .from(kanbanProjects)
        .where(inArray(kanbanProjects.id, uniqueProjectIds))
        .all();
      if (matchedProjects.length !== uniqueProjectIds.length) {
        return c.json({ error: 'Um ou mais projetos selecionados não foram encontrados.' }, 400);
      }
    }

    if (parsed.data.mode === 'user' && parsed.data.userId && parsed.data.createAiUser) {
      return c.json(
        { error: 'Informe um usuário existente ou os dados para criar uma nova conta IA.' },
        400,
      );
    }
    if (parsed.data.mode === 'user' && !parsed.data.userId && !parsed.data.createAiUser) {
      return c.json(
        { error: 'Selecione um usuário existente ou crie uma conta dedicada para a IA.' },
        400,
      );
    }

    let targetUser: {
      id: string;
      email: string;
      name: string;
      role: 'admin' | 'member';
      status: 'pending' | 'active' | 'disabled';
    };
    let createdUser: {
      id: string;
      email: string;
      name: string;
      role: 'member';
      status: 'active';
    } | null = null;

    const now = new Date();
    const nowMs = now.getTime();
    const connectorId = crypto.randomUUID();
    const secret = await generateAiConnectorSecret();
    const expiresAt = parsed.data.expiresInDays
      ? new Date(nowMs + parsed.data.expiresInDays * 86_400_000)
      : null;

    const batchStatements: D1PreparedStatement[] = [];

    if (parsed.data.mode === 'user' && parsed.data.createAiUser) {
      const aiEmail = parsed.data.createAiUser.email.toLowerCase();
      const expectedSuffix = `@${c.env.ALLOWED_EMAIL_DOMAIN.toLowerCase()}`;
      if (!aiEmail.endsWith(expectedSuffix)) {
        return c.json({ error: `O e-mail da conta IA deve terminar com ${expectedSuffix}.` }, 400);
      }

      const [existingUser, existingMailbox] = await Promise.all([
        db.select({ id: users.id }).from(users).where(eq(users.email, aiEmail)).get(),
        db.select({ id: mailboxes.id }).from(mailboxes).where(eq(mailboxes.address, aiEmail)).get(),
      ]);
      if (existingUser || existingMailbox) {
        return c.json({ error: 'Já existe uma conta ou caixa com este e-mail.' }, 409);
      }

      const newUserId = crypto.randomUUID();
      const mailboxId = crypto.randomUUID();
      const calendarId = crypto.randomUUID();
      const aiName = parsed.data.createAiUser.name;

      batchStatements.push(
        c.env.DB.prepare(
          'INSERT INTO users (id, email, name, recovery_email, role, status, activated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(newUserId, aiEmail, aiName, null, 'member', 'active', nowMs, nowMs),
        c.env.DB.prepare('INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)').bind(
          newUserId,
          nowMs,
        ),
        c.env.DB.prepare(
          'INSERT INTO mailboxes (id, address, display_name, type, created_at) VALUES (?, ?, ?, ?, ?)',
        ).bind(mailboxId, aiEmail, aiName, 'personal', nowMs),
        c.env.DB.prepare(
          'INSERT INTO mailbox_members (id, mailbox_id, user_id, permission) VALUES (?, ?, ?, ?)',
        ).bind(crypto.randomUUID(), mailboxId, newUserId, 'owner'),
        c.env.DB.prepare(
          'INSERT INTO calendars (id, owner_id, name, tone, color, visible, time_zone) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          calendarId,
          newUserId,
          'Agenda principal',
          'secondary',
          '#0B5BDB',
          1,
          'America/Sao_Paulo',
        ),
      );

      targetUser = {
        id: newUserId,
        email: aiEmail,
        name: aiName,
        role: 'member',
        status: 'active',
      };
      createdUser = {
        id: newUserId,
        email: aiEmail,
        name: aiName,
        role: 'member',
        status: 'active',
      };
    } else if (parsed.data.userId) {
      const existing = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          status: users.status,
        })
        .from(users)
        .where(eq(users.id, parsed.data.userId))
        .get();
      if (!existing || existing.status === 'disabled') {
        return c.json({ error: 'Usuário selecionado não encontrado ou desativado.' }, 404);
      }
      targetUser = existing;
    } else {
      targetUser = {
        id: adminUser.id,
        email: adminUser.email,
        name: adminUser.name,
        role: adminUser.role,
        status: adminUser.status,
      };
    }

    if (parsed.data.mode === 'user') {
      const targetProjectIds =
        uniqueProjectIds.length > 0
          ? uniqueProjectIds
          : (await db.select({ id: kanbanProjects.id }).from(kanbanProjects).all()).map(
              (p) => p.id,
            );
      const membershipRole = parsed.data.createAiUser?.projectRole ?? 'member';
      for (const projectId of targetProjectIds) {
        batchStatements.push(
          c.env.DB.prepare(
            'INSERT INTO kanban_project_members (id, project_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role',
          ).bind(crypto.randomUUID(), projectId, targetUser.id, membershipRole, nowMs),
        );
      }
    }

    batchStatements.push(
      c.env.DB.prepare(
        'INSERT INTO ai_connectors (id, name, provider, mode, user_id, token_prefix, token_hash, scopes_json, project_ids_json, status, last_used_at, expires_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        connectorId,
        parsed.data.name,
        parsed.data.provider,
        parsed.data.mode,
        targetUser.id,
        secret.tokenPrefix,
        secret.tokenHash,
        JSON.stringify(uniqueScopes),
        JSON.stringify(uniqueProjectIds),
        'active',
        null,
        expiresAt ? expiresAt.getTime() : null,
        adminUser.id,
        nowMs,
        nowMs,
      ),
    );

    await c.env.DB.batch(batchStatements);

    const saved = await db
      .select()
      .from(aiConnectors)
      .where(eq(aiConnectors.id, connectorId))
      .get();

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'ai.connector.create',
      targetType: 'ai_connector',
      targetId: connectorId,
      status: 'success',
      metadata: {
        name: parsed.data.name,
        provider: parsed.data.provider,
        mode: parsed.data.mode,
        scopes: uniqueScopes,
        projectIds: uniqueProjectIds,
        keyPrefix: secret.tokenPrefix,
        targetUserId: targetUser.id,
        createdAiUserEmail: createdUser?.email ?? null,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    if (!saved) {
      return c.json({ error: 'Falha ao carregar conector criado.' }, 500);
    }

    return c.json(
      {
        connector: serializeConnector(saved, targetUser),
        rawToken: secret.rawToken,
        createdUser,
      },
      201,
    );
  });

  router.patch('/ai-connectors/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = patchConnectorSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, 400);
    }

    const connectorId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(aiConnectors)
      .where(eq(aiConnectors.id, connectorId))
      .get();
    if (!existing) {
      return c.json({ error: 'Conector de IA não encontrado.' }, 404);
    }

    const updates: Partial<typeof aiConnectors.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.name !== undefined) {
      updates.name = parsed.data.name;
    }
    if (parsed.data.scopes !== undefined) {
      updates.scopesJson = JSON.stringify(Array.from(new Set(parsed.data.scopes)));
    }
    if (parsed.data.status !== undefined) {
      updates.status = parsed.data.status;
    }

    let nextProjectIds: string[] | undefined;
    if (parsed.data.projectIds !== undefined) {
      nextProjectIds = Array.from(new Set(parsed.data.projectIds));
      if (nextProjectIds.length > 0) {
        const matchedProjects = await db
          .select({ id: kanbanProjects.id })
          .from(kanbanProjects)
          .where(inArray(kanbanProjects.id, nextProjectIds))
          .all();
        if (matchedProjects.length !== nextProjectIds.length) {
          return c.json({ error: 'Um ou mais projetos selecionados não foram encontrados.' }, 400);
        }
      }
      updates.projectIdsJson = JSON.stringify(nextProjectIds);
    }

    await db.update(aiConnectors).set(updates).where(eq(aiConnectors.id, connectorId));

    if (existing.mode === 'user' && nextProjectIds && nextProjectIds.length > 0) {
      const now = new Date();
      for (const projectId of nextProjectIds) {
        await db
          .insert(kanbanProjectMembers)
          .values({
            id: crypto.randomUUID(),
            projectId,
            userId: existing.userId,
            role: 'member',
            createdAt: now,
          })
          .onConflictDoNothing();
      }
    }

    const [updated, targetUser] = await Promise.all([
      db.select().from(aiConnectors).where(eq(aiConnectors.id, connectorId)).get(),
      db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          status: users.status,
        })
        .from(users)
        .where(eq(users.id, existing.userId))
        .get(),
    ]);

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'ai.connector.update',
      targetType: 'ai_connector',
      targetId: connectorId,
      status: 'success',
      metadata: {
        name: updated?.name ?? existing.name,
        status: updated?.status ?? existing.status,
        keyPrefix: existing.tokenPrefix,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      ok: true,
      connector: serializeConnector(updated ?? existing, targetUser ?? null),
    });
  });

  router.post('/ai-connectors/:id/rotate', async (c) => {
    const connectorId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(aiConnectors)
      .where(eq(aiConnectors.id, connectorId))
      .get();
    if (!existing) {
      return c.json({ error: 'Conector de IA não encontrado.' }, 404);
    }

    const secret = await generateAiConnectorSecret();
    const now = new Date();
    await db
      .update(aiConnectors)
      .set({
        tokenPrefix: secret.tokenPrefix,
        tokenHash: secret.tokenHash,
        updatedAt: now,
      })
      .where(eq(aiConnectors.id, connectorId));

    const [updated, targetUser] = await Promise.all([
      db.select().from(aiConnectors).where(eq(aiConnectors.id, connectorId)).get(),
      db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          status: users.status,
        })
        .from(users)
        .where(eq(users.id, existing.userId))
        .get(),
    ]);

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'ai.connector.rotate',
      targetType: 'ai_connector',
      targetId: connectorId,
      status: 'success',
      metadata: {
        name: existing.name,
        keyPrefix: secret.tokenPrefix,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({
      connector: serializeConnector(updated ?? existing, targetUser ?? null),
      rawToken: secret.rawToken,
    });
  });

  router.delete('/ai-connectors/:id', async (c) => {
    const connectorId = c.req.param('id');
    const adminUser = c.get('adminUser');
    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(aiConnectors)
      .where(eq(aiConnectors.id, connectorId))
      .get();
    if (!existing) {
      return c.json({ error: 'Conector de IA não encontrado.' }, 404);
    }

    await db.delete(aiConnectors).where(eq(aiConnectors.id, connectorId));

    await recordAuditLog(db, {
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: 'ai.connector.delete',
      targetType: 'ai_connector',
      targetId: connectorId,
      status: 'success',
      metadata: {
        name: existing.name,
        keyPrefix: existing.tokenPrefix,
      },
      ...getRequestAuditContext(c.req.raw.headers),
    });

    return c.json({ ok: true });
  });

  return router;
}
