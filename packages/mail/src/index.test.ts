import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildRawEmailR2Key,
  buildSimpleRfc822,
  buildSnippet,
  parseRawEmail,
  stripUnsafeHtml,
} from './index.ts';

void describe('mail helpers', async () => {
  await it('builds deterministic R2 keys and snippets', () => {
    assert.equal(buildRawEmailR2Key('mb_1', 'msg_1'), 'mail/raw/mb_1/msg_1.eml');
    assert.equal(buildSnippet('  Hello   world  '), 'Hello world');
  });

  await it('parses raw MIME messages', async () => {
    const raw = [
      'From: "Mariana Costa" <mariana@example.com>',
      'To: tiago@inovacode.dev',
      'Subject: Boas vindas',
      'Message-ID: <abc123@example.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Corpo da mensagem de teste.',
    ].join('\r\n');

    const parsed = await parseRawEmail(new TextEncoder().encode(raw).buffer);
    assert.equal(parsed.fromName, 'Mariana Costa');
    assert.equal(parsed.subject, 'Boas vindas');
    assert.equal(parsed.messageId, '<abc123@example.com>');
    assert.equal(parsed.snippet, 'Corpo da mensagem de teste.');
  });

  await it('strips dangerous script and event handlers from HTML', () => {
    const dirty =
      '<p onclick="evil()">Oi</p><script>alert(1)</script><a href="javascript:x()">link</a>';
    const clean = stripUnsafeHtml(dirty);
    assert.equal(clean.includes('<script>'), false);
    assert.equal(clean.includes('onclick'), false);
    assert.equal(clean.includes('javascript:'), false);
  });

  await it('builds valid RFC 822 text messages', () => {
    const raw = buildSimpleRfc822({
      fromName: 'Tito',
      fromAddr: 'admin@inovacode.dev',
      to: ['equipe@inovacode.dev'],
      subject: 'Teste',
      messageId: '<1@inovacode.dev>',
      bodyText: 'Olá!',
    });
    assert.match(raw, /From: "Tito" <admin@inovacode.dev>/);
    assert.match(raw, /Subject: Teste/);
  });
});
