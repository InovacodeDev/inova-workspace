import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { app, createApp } from './worker.ts';

function createMockEnv(
  overrides: Partial<
    Env & { CF_ACCESS_AUD?: string; LOCAL_DEV_AUTH?: string; LOCAL_DEV_USER_EMAIL?: string }
  > = {},
) {
  return {
    APP_URL: 'https://mail.inovacode.dev',
    ALLOWED_EMAIL_DOMAIN: 'inovacode.dev',
    CF_TEAM_DOMAIN: 'https://novacode.cloudflareaccess.com',
    ...overrides,
  } as Env & { CF_ACCESS_AUD?: string; LOCAL_DEV_AUTH?: string; LOCAL_DEV_USER_EMAIL?: string };
}

void describe('workspace worker routes', async () => {
  await it('returns health status on /api/v1/health with outbound disabled', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/health'),
      createMockEnv(),
    );
    assert.equal(response.status, 200);
    const body = await response.json<{
      ok: boolean;
      domain: string;
      outboundEnabled: boolean;
    }>();
    assert.deepEqual(body, {
      ok: true,
      domain: 'inovacode.dev',
      outboundEnabled: false,
    });
  });

  await it('returns 500 when CF_ACCESS_AUD is missing on protected routes', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me'),
      createMockEnv(),
    );
    assert.equal(response.status, 500);
  });

  await it('returns 401 when Cloudflare Access header is missing', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me'),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 401);
  });

  await it('blocks outbound email requests to external domains with 403', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const testApp = createApp({ jwks });

    const token = await new SignJWT({ email: 'dev@inovacode.dev' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://novacode.cloudflareaccess.com')
      .setAudience('aud-test')
      .setSubject('user-1')
      .setExpirationTime('10m')
      .sign(privateKey);

    const response = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/mail/send', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          to: ['externo@gmail.com'],
          subject: 'Teste externo',
          bodyText: 'Bloqueado nesta fase.',
        }),
      }),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 403);
    const body = await response.json<{ code: string; externalRecipients: string[] }>();
    assert.equal(body.code, 'outbound_disabled');
    assert.deepEqual(body.externalRecipients, ['externo@gmail.com']);
  });

  await it('validates payload on /api/v1/mail/send with 400 when malformed', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const testApp = createApp({ jwks });

    const token = await new SignJWT({ email: 'dev@inovacode.dev' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://novacode.cloudflareaccess.com')
      .setAudience('aud-test')
      .setSubject('user-1')
      .setExpirationTime('10m')
      .sign(privateKey);

    const response = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/mail/send', {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ to: [] }),
      }),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 400);
  });

  await it('never enables LOCAL_DEV_AUTH on non-localhost hosts', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/me'),
      createMockEnv({
        LOCAL_DEV_AUTH: 'true',
        LOCAL_DEV_USER_EMAIL: 'admin@inovacode.dev',
      }),
    );
    assert.equal(response.status, 500);
  });

  await it('returns 404 for removed dev seed route even when authenticated', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const testApp = createApp({ jwks });

    const token = await new SignJWT({ email: 'dev@inovacode.dev' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://novacode.cloudflareaccess.com')
      .setAudience('aud-test')
      .setSubject('user-1')
      .setExpirationTime('10m')
      .sign(privateKey);

    const response = await testApp.fetch(
      new Request('https://mail.inovacode.dev/api/v1/dev/seed', {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': token },
      }),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test', LOCAL_DEV_AUTH: 'true' }),
    );
    assert.equal(response.status, 404);
  });

  await it('exposes OIDC discovery metadata without Access header', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/.well-known/openid-configuration'),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 200);
    const body = await response.json<{
      issuer: string;
      authorization_endpoint: string;
      token_endpoint: string;
      userinfo_endpoint: string;
      jwks_uri: string;
      code_challenge_methods_supported: string[];
    }>();
    assert.equal(body.issuer, 'https://mail.inovacode.dev');
    assert.equal(body.authorization_endpoint, 'https://mail.inovacode.dev/oauth/authorize');
    assert.equal(body.token_endpoint, 'https://mail.inovacode.dev/oauth/token');
    assert.equal(body.userinfo_endpoint, 'https://mail.inovacode.dev/oauth/userinfo');
    assert.equal(body.jwks_uri, 'https://mail.inovacode.dev/.well-known/jwks.json');
    assert.deepEqual(body.code_challenge_methods_supported, ['S256']);
  });

  await it('validates missing token on public activation inspect without Access header', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/public/activation/inspect'),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 400);
  });

  await it('requires authentication on /api/v1/security/password', async () => {
    const response = await app.fetch(
      new Request('https://mail.inovacode.dev/api/v1/security/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ newPassword: 'ValidPassword123!' }),
      }),
      createMockEnv({ CF_ACCESS_AUD: 'aud-test' }),
    );
    assert.equal(response.status, 401);
  });
});
