import { SignJWT, exportJWK, generateKeyPair, importJWK } from 'jose';
import type { JWK } from 'jose';

export interface OidcKeyRecord {
  kid: string;
  alg: string;
  publicJwkJson: string;
  privateJwkJson: string;
}

export async function generateOidcSigningKeyPair(): Promise<OidcKeyRecord> {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const kid = `inova-${crypto.randomUUID().slice(0, 8)}`;
  const publicJwk = await exportJWK(publicKey);
  const privateJwk = await exportJWK(privateKey);

  publicJwk.kid = kid;
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';

  privateJwk.kid = kid;
  privateJwk.alg = 'RS256';
  privateJwk.use = 'sig';

  return {
    kid,
    alg: 'RS256',
    publicJwkJson: JSON.stringify(publicJwk),
    privateJwkJson: JSON.stringify(privateJwk),
  };
}

export interface SignOidcIdTokenInput {
  keyRecord: OidcKeyRecord;
  issuer: string;
  subject: string;
  audience: string;
  email: string;
  name: string;
  nonce?: string | null;
}

export async function signOidcIdToken(input: SignOidcIdTokenInput): Promise<string> {
  const jwk = JSON.parse(input.keyRecord.privateJwkJson) as JWK;
  const privateKey = await importJWK(jwk, input.keyRecord.alg);

  const claims: Record<string, unknown> = {
    email: input.email,
    email_verified: true,
    name: input.name,
  };
  if (input.nonce) {
    claims.nonce = input.nonce;
  }

  return new SignJWT(claims)
    .setProtectedHeader({ alg: input.keyRecord.alg, kid: input.keyRecord.kid, typ: 'JWT' })
    .setIssuer(input.issuer)
    .setSubject(input.subject)
    .setAudience(input.audience)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey);
}
