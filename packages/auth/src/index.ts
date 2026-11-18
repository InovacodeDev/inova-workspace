import { createRemoteJWKSet, jwtVerify } from 'jose';

export * from './adminGuard.ts';
export * from './crypto.ts';
export * from './oidc.ts';
export * from './webauthn.ts';

export interface AccessIdentity {
  email: string;
  subject: string;
}

export interface VerifyAccessInput {
  token: string;
  teamDomain: string;
  audience: string;
  allowedDomain?: string;
  jwks?: Parameters<typeof jwtVerify>[1];
}

export class AccessAuthError extends Error {
  readonly code: 'missing_token' | 'invalid_token' | 'domain_not_allowed';

  constructor(code: 'missing_token' | 'invalid_token' | 'domain_not_allowed', message: string) {
    super(message);
    this.code = code;
  }
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getRemoteJwks(normalizedIssuer: string): ReturnType<typeof createRemoteJWKSet> {
  const cached = jwksCache.get(normalizedIssuer);
  if (cached) {
    return cached;
  }
  const created = createRemoteJWKSet(new URL(`${normalizedIssuer}/cdn-cgi/access/certs`));
  jwksCache.set(normalizedIssuer, created);
  return created;
}

export function extractAccessToken(headers: Headers): string | null {
  const headerToken = headers.get('cf-access-jwt-assertion');
  if (headerToken && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  const cookieHeader = headers.get('cookie');
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith('CF_Authorization=')) {
        const rawCookieToken = trimmed.slice('CF_Authorization='.length).trim();
        if (rawCookieToken.length > 0) {
          try {
            return decodeURIComponent(rawCookieToken);
          } catch {
            return rawCookieToken;
          }
        }
      }
    }
  }
  return null;
}

export async function verifyAccessToken(input: VerifyAccessInput): Promise<AccessIdentity> {
  if (!input.token) {
    throw new AccessAuthError('missing_token', 'Missing Cloudflare Access JWT');
  }

  const normalizedIssuer = input.teamDomain.replace(/\/+$/, '');
  const jwks = input.jwks ?? getRemoteJwks(normalizedIssuer);
  const audiences = input.audience
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const audience =
    audiences.length === 1 ? audiences[0] : audiences.length > 1 ? audiences : input.audience;

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(input.token, jwks, {
      issuer: normalizedIssuer,
      audience,
      clockTolerance: 60,
    });
    payload = verified.payload;
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : 'JWT verification failed';
    throw new AccessAuthError('invalid_token', reason);
  }

  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
  const subject = typeof payload.sub === 'string' ? payload.sub : '';
  if (!email || !subject) {
    throw new AccessAuthError('invalid_token', 'Access JWT missing email or sub claim');
  }

  if (input.allowedDomain) {
    const expectedSuffix = `@${input.allowedDomain.toLowerCase()}`;
    if (!email.endsWith(expectedSuffix)) {
      throw new AccessAuthError(
        'domain_not_allowed',
        `Email domain rejected; expected ${expectedSuffix}`,
      );
    }
  }

  return { email, subject };
}
