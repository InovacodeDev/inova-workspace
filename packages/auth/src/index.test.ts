import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { AccessAuthError, verifyAccessToken } from './index.ts';

void describe('verifyAccessToken', async () => {
  await it('accepts a valid Cloudflare Access JWT for inovacode.dev', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });

    const token = await new SignJWT({ email: 'dev@inovacode.dev' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://novacode.cloudflareaccess.com')
      .setAudience('test-aud')
      .setSubject('user-123')
      .setExpirationTime('10m')
      .sign(privateKey);

    const identity = await verifyAccessToken({
      token,
      teamDomain: 'https://novacode.cloudflareaccess.com',
      audience: 'test-aud',
      allowedDomain: 'inovacode.dev',
      jwks,
    });

    assert.equal(identity.email, 'dev@inovacode.dev');
    assert.equal(identity.subject, 'user-123');
  });

  await it('rejects emails outside the allowed domain', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });

    const token = await new SignJWT({ email: 'outsider@gmail.com' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://novacode.cloudflareaccess.com')
      .setAudience('test-aud')
      .setSubject('user-456')
      .setExpirationTime('10m')
      .sign(privateKey);

    await assert.rejects(
      () =>
        verifyAccessToken({
          token,
          teamDomain: 'https://novacode.cloudflareaccess.com',
          audience: 'test-aud',
          allowedDomain: 'inovacode.dev',
          jwks,
        }),
      (err: unknown) => err instanceof AccessAuthError && err.code === 'domain_not_allowed',
    );
  });
});
