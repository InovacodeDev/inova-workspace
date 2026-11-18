import { and, desc, eq, like, lt, or } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { auditLogs, createDb } from '@inovamail/db';
import type { HonoAppContext } from './types.ts';

const auditQuerySchema = z.object({
  action: z.string().trim().max(120).optional(),
  actor: z.string().trim().max(200).optional(),
  target: z.string().trim().max(200).optional(),
  status: z.enum(['success', 'failure']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.string().trim().optional(),
});

function parseBeforeCursor(raw: string): { date: Date; id: string | null } | null {
  const separatorIndex = raw.indexOf('|');
  const rawDate = separatorIndex >= 0 ? raw.slice(0, separatorIndex) : raw;
  const rawId = separatorIndex >= 0 ? raw.slice(separatorIndex + 1).trim() : '';
  if (separatorIndex >= 0 && rawId.length === 0) {
    return null;
  }

  let date: Date;
  if (/^\d+$/.test(rawDate)) {
    const ms = Number(rawDate);
    if (!Number.isFinite(ms)) return null;
    date = new Date(ms);
  } else {
    const timestamp = Date.parse(rawDate);
    if (Number.isNaN(timestamp)) return null;
    date = new Date(timestamp);
  }

  if (Number.isNaN(date.getTime())) return null;
  return { date, id: rawId.length > 0 ? rawId : null };
}

function parseMetadata(metadataJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(metadataJson);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function createAuditRoutes() {
  const router = new Hono<HonoAppContext>();

  router.get('/audit-logs', async (c) => {
    const rawQuery = {
      action: c.req.query('action') || undefined,
      actor: c.req.query('actor') || undefined,
      target: c.req.query('target') || undefined,
      status: c.req.query('status') || undefined,
      limit: c.req.query('limit') || undefined,
      before: c.req.query('before') || undefined,
    };

    const parsed = auditQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      return c.json({ error: 'Filtros de auditoria inválidos.', issues: parsed.error.issues }, 400);
    }

    const conditions: SQL[] = [];
    if (parsed.data.action) {
      conditions.push(like(auditLogs.action, `%${parsed.data.action}%`));
    }
    if (parsed.data.actor) {
      const actorFilter = or(
        like(auditLogs.actorEmail, `%${parsed.data.actor.toLowerCase()}%`),
        eq(auditLogs.actorUserId, parsed.data.actor),
      );
      if (actorFilter) {
        conditions.push(actorFilter);
      }
    }
    if (parsed.data.target) {
      conditions.push(like(auditLogs.targetId, `%${parsed.data.target}%`));
    }
    if (parsed.data.status) {
      conditions.push(eq(auditLogs.status, parsed.data.status));
    }
    if (parsed.data.before) {
      const cursor = parseBeforeCursor(parsed.data.before);
      if (!cursor) {
        return c.json({ error: 'Parâmetro before inválido.' }, 400);
      }
      if (cursor.id) {
        const tieBreakCondition = or(
          lt(auditLogs.createdAt, cursor.date),
          and(eq(auditLogs.createdAt, cursor.date), lt(auditLogs.id, cursor.id)),
        );
        if (tieBreakCondition) {
          conditions.push(tieBreakCondition);
        }
      } else {
        conditions.push(lt(auditLogs.createdAt, cursor.date));
      }
    }

    const db = createDb(c.env.DB);
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const rows = await db
      .select()
      .from(auditLogs)
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(parsed.data.limit + 1)
      .all();

    const hasMore = rows.length > parsed.data.limit;
    const sliced = hasMore ? rows.slice(0, parsed.data.limit) : rows;
    const lastRow = sliced[sliced.length - 1];

    return c.json({
      logs: sliced.map((row) => ({
        id: row.id,
        actorUserId: row.actorUserId,
        actorEmail: row.actorEmail,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        status: row.status,
        metadata: parseMetadata(row.metadataJson),
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
      })),
      nextBefore: hasMore && lastRow ? `${lastRow.createdAt.toISOString()}|${lastRow.id}` : null,
    });
  });

  return router;
}
