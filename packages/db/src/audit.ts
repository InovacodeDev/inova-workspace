import type { AppDb } from './index.ts';
import { auditLogs } from './schema.ts';

export type AuditStatus = 'success' | 'failure';

export interface AuditLogInput {
  id?: string;
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  status?: AuditStatus;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt?: Date;
}

export interface AuditLogRecord {
  id: string;
  actorUserId: string | null;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  status: AuditStatus;
  metadataJson: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

// REGEX: matches sensitive credential, token, secret, source URL, and private key field names for audit redaction
const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|private_?key|private_?jwk|authorization|cookie|api_?key|passphrase|credential|source_?url)/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  if (value instanceof Date) {
    return false;
  }
  return true;
}

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }
  if (isPlainRecord(value)) {
    const sanitized: Record<string, unknown> = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      sanitized[key] = SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : sanitizeValue(nestedValue);
    }
    return sanitized;
  }
  return value;
}

export function buildAuditLogRecord(entry: AuditLogInput): AuditLogRecord {
  const normalizedEmail = entry.actorEmail ? entry.actorEmail.trim().toLowerCase() : null;
  const sanitizedMetadata = entry.metadata ? sanitizeValue(entry.metadata) : {};

  return {
    id: entry.id ?? crypto.randomUUID(),
    actorUserId: entry.actorUserId ?? null,
    actorEmail: normalizedEmail && normalizedEmail.length > 0 ? normalizedEmail : null,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    status: entry.status ?? 'success',
    metadataJson: JSON.stringify(sanitizedMetadata),
    ipAddress: entry.ipAddress ?? null,
    userAgent: entry.userAgent ?? null,
    createdAt: entry.createdAt ?? new Date(),
  };
}

export async function recordAuditLog(db: AppDb, entry: AuditLogInput): Promise<void> {
  const record = buildAuditLogRecord(entry);
  await db.insert(auditLogs).values(record);
}
