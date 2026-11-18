import { eq } from 'drizzle-orm';
import type { AppDb } from './index.ts';
import { aiConnectors, users } from './schema.ts';

export const AI_CONNECTOR_PROVIDERS = [
  'mcp',
  'claude',
  'openai',
  'cursor',
  'antigravity',
  'custom',
] as const;

export type AiConnectorProvider = (typeof AI_CONNECTOR_PROVIDERS)[number];

export const AI_CONNECTOR_MODES = ['global', 'user'] as const;

export type AiConnectorMode = (typeof AI_CONNECTOR_MODES)[number];

export const AI_CONNECTOR_SCOPES = [
  'kanban:read',
  'kanban:write',
  'docs:read',
  'docs:write',
  'mail:read',
  'mail:write',
  'calendar:read',
  'calendar:write',
  'drive:read',
  'drive:write',
] as const;

export type AiConnectorScope = (typeof AI_CONNECTOR_SCOPES)[number];

export const AI_CONNECTOR_TOKEN_PREFIX = 'inova_ai_';

const VALID_SCOPES_SET: ReadonlySet<string> = new Set(AI_CONNECTOR_SCOPES);

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function parseConnectorScopes(raw: string): AiConnectorScope[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique = new Set<AiConnectorScope>();
    for (const item of parsed) {
      if (typeof item === 'string' && VALID_SCOPES_SET.has(item)) {
        unique.add(item as AiConnectorScope);
      }
    }
    return Array.from(unique);
  } catch {
    return [];
  }
}

export function parseConnectorProjectIds(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique = new Set<string>();
    for (const item of parsed) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (trimmed.length > 0) {
          unique.add(trimmed);
        }
      }
    }
    return Array.from(unique);
  } catch {
    return [];
  }
}

export function extractAiConnectorToken(headers: Headers): string | null {
  const authHeader = headers.get('authorization')?.trim() ?? '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (
      bearer.startsWith(AI_CONNECTOR_TOKEN_PREFIX) &&
      bearer.length > AI_CONNECTOR_TOKEN_PREFIX.length
    ) {
      return bearer;
    }
  }
  const apiKeyHeader = headers.get('x-inova-ai-key')?.trim() ?? '';
  if (
    apiKeyHeader.startsWith(AI_CONNECTOR_TOKEN_PREFIX) &&
    apiKeyHeader.length > AI_CONNECTOR_TOKEN_PREFIX.length
  ) {
    return apiKeyHeader;
  }
  return null;
}

export async function hashConnectorToken(rawToken: string): Promise<string> {
  const encoded = new TextEncoder().encode(rawToken);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

export async function generateAiConnectorSecret(): Promise<{
  rawToken: string;
  tokenPrefix: string;
  tokenHash: string;
}> {
  const randomBytes = new Uint8Array(24);
  crypto.getRandomValues(randomBytes);
  const hexSuffix = bytesToHex(randomBytes);
  const rawToken = `${AI_CONNECTOR_TOKEN_PREFIX}${hexSuffix}`;
  const tokenPrefix = rawToken.slice(0, AI_CONNECTOR_TOKEN_PREFIX.length + 8);
  const tokenHash = await hashConnectorToken(rawToken);
  return { rawToken, tokenPrefix, tokenHash };
}

export function hasConnectorScope(
  scopes: ReadonlyArray<AiConnectorScope>,
  required: AiConnectorScope,
): boolean {
  if (scopes.includes(required)) {
    return true;
  }
  if (required.endsWith(':read')) {
    const writeEquivalent = `${required.slice(0, -5)}:write` as AiConnectorScope;
    return scopes.includes(writeEquivalent);
  }
  return false;
}

export type AuthenticateAiConnectorResult =
  | {
      ok: true;
      connector: typeof aiConnectors.$inferSelect;
      user: typeof users.$inferSelect;
      effectiveUser: typeof users.$inferSelect;
      scopes: AiConnectorScope[];
      projectIds: string[];
    }
  | {
      ok: false;
      status: 401 | 403;
      code:
        'invalid_connector_token' | 'connector_revoked' | 'connector_expired' | 'account_disabled';
      message: string;
    };

export async function authenticateAiConnectorToken(
  db: AppDb,
  rawToken: string,
): Promise<AuthenticateAiConnectorResult> {
  if (!rawToken.startsWith(AI_CONNECTOR_TOKEN_PREFIX)) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_connector_token',
      message: 'Token de conector de IA inválido.',
    };
  }

  const tokenHash = await hashConnectorToken(rawToken);
  const row = await db
    .select({
      connector: aiConnectors,
      user: users,
    })
    .from(aiConnectors)
    .innerJoin(users, eq(aiConnectors.userId, users.id))
    .where(eq(aiConnectors.tokenHash, tokenHash))
    .get();

  if (!row) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_connector_token',
      message: 'Token de conector de IA inválido.',
    };
  }

  const { connector, user } = row;
  if (connector.status !== 'active') {
    return {
      ok: false,
      status: 401,
      code: 'connector_revoked',
      message: 'Conector de IA revogado.',
    };
  }

  const now = new Date();
  if (connector.expiresAt && connector.expiresAt.getTime() <= now.getTime()) {
    return {
      ok: false,
      status: 401,
      code: 'connector_expired',
      message: 'Conector de IA expirado.',
    };
  }

  if (user.status === 'disabled') {
    return {
      ok: false,
      status: 403,
      code: 'account_disabled',
      message: 'Conta vinculada ao conector está desativada.',
    };
  }

  await db.update(aiConnectors).set({ lastUsedAt: now }).where(eq(aiConnectors.id, connector.id));

  const effectiveUser = connector.mode === 'global' ? { ...user, role: 'admin' as const } : user;

  return {
    ok: true,
    connector,
    user,
    effectiveUser,
    scopes: parseConnectorScopes(connector.scopesJson),
    projectIds: parseConnectorProjectIds(connector.projectIdsJson),
  };
}
