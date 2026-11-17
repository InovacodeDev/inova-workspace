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

export function extractAccessToken(headers: Headers): string | null {
  const headerToken = headers.get('cf-access-jwt-assertion');
  if (headerToken && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  return null;
}

export async function verifyAccessToken(input: VerifyAccessInput): Promise<AccessIdentity> {
  if (!input.token) {
    throw new AccessAuthError('missing_token', 'Missing Cloudflare Access JWT');
  }

  const normalizedIssuer = input.teamDomain.replace(/\/+$/, '');
  const jwks =
    input.jwks ?? createRemoteJWKSet(new URL(`${normalizedIssuer}/cdn-cgi/access/certs`));

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(input.token, jwks, {
      issuer: normalizedIssuer,
      audience: input.audience,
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
