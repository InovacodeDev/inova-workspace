import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import type { JWK } from 'jose';
import {
  AccessAuthError,
  generateOidcSigningKeyPair,
  hashPassword,
  resolvePasskeyRpId,
  signOidcIdToken,
  verifyAccessToken,
  verifyPassword,
  verifyPkceS256,
} from './index.ts';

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

void describe('password, OIDC, and WebAuthn helpers', async () => {
  await it('hashes and verifies passwords via WebCrypto PBKDF2', async () => {
    const hash = await hashPassword('SenhaForte!2026');
    assert.equal(await verifyPassword('SenhaForte!2026', hash), true);
    assert.equal(await verifyPassword('SenhaErrada', hash), false);
  });

  await it('signs and verifies OIDC ID tokens with generated RSA keys', async () => {
    const keyRecord = await generateOidcSigningKeyPair();
    const idToken = await signOidcIdToken({
      keyRecord,
      issuer: 'https://auth.inovacode.dev',
      subject: 'user-abc',
      audience: 'client-claude',
      email: 'tito@inovacode.dev',
      name: 'Tito Moreira',
      nonce: 'nonce-123',
    });

    const pubJwk = JSON.parse(keyRecord.publicJwkJson) as JWK;
    const jwks = createLocalJWKSet({ keys: [pubJwk] });
    const verified = await jwtVerify(idToken, jwks, {
      issuer: 'https://auth.inovacode.dev',
      audience: 'client-claude',
    });

    assert.equal(verified.payload.sub, 'user-abc');
    assert.equal(verified.payload.email, 'tito@inovacode.dev');
    assert.equal(verified.payload.nonce, 'nonce-123');
  });

  await it('verifies PKCE S256 challenge and resolves parent RP ID', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    assert.equal(await verifyPkceS256(verifier, challenge), true);
    assert.equal(await verifyPkceS256('wrong', challenge), false);

    assert.equal(resolvePasskeyRpId('auth.inovacode.dev', 'inovacode.dev'), 'inovacode.dev');
    assert.equal(resolvePasskeyRpId('mail.inovacode.dev', 'inovacode.dev'), 'inovacode.dev');
    assert.equal(resolvePasskeyRpId('localhost', 'inovacode.dev'), 'localhost');
  });
});
