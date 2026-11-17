import PostalMime from 'postal-mime';

export interface ParsedAttachment {
  filename: string;
  mimeType: string;
  content: ArrayBuffer;
  disposition: 'attachment' | 'inline';
  contentId: string | null;
}

export interface ParsedEmail {
  fromName: string;
  subject: string;
  messageId: string | null;
  inReplyTo: string | null;
  text: string;
  html: string;
  snippet: string;
  attachments: ParsedAttachment[];
}

export function buildRawEmailR2Key(mailboxId: string, messageId: string): string {
  return `mail/raw/${mailboxId}/${messageId}.eml`;
}

export function buildSnippet(text: string, maxLength = 140): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function sanitizeCssBlock(css: string): string {
  // REGEX: strip @import, expression(), behavior, -moz-binding, and scriptable URI schemes from CSS blocks
  return css
    .replace(/@import\b[^;]*(?:;|$)/gi, '')
    .replace(/expression\s*\(/gi, 'invalid(')
    .replace(/behavior\s*:/gi, 'invalid:')
    .replace(/-moz-binding\s*:/gi, 'invalid:')
    .replace(/(?:javascript|vbscript)\s*:/gi, 'invalid:');
}

export function stripUnsafeHtml(html: string): string {
  // REGEX: remove script/iframe/object/embed/form/base/link/meta tags, inline event handlers, scriptable URIs, and unsafe CSS directives
  return html
    .replace(/<(script|iframe|object|embed|form|base)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|base|link|meta)[^>]*\/?>/gi, '')
    .replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_match, attrs: string, css: string) => {
      const safeAttrs = attrs.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      return `<style${safeAttrs}>${sanitizeCssBlock(css)}</style>`;
    })
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action)\s*=\s*(["'])\s*(?:javascript|vbscript):[^"']*\2/gi, '$1="#"')
    .replace(/(href|src|action)\s*=\s*(?:javascript|vbscript):[^\s>]+/gi, '$1="#"')
    .replace(/(href|src)\s*=\s*(["'])\s*data:text\/html[^"']*\2/gi, '$1="#"');
}

export function buildSimpleRfc822(input: {
  fromName: string;
  fromAddr: string;
  to: string[];
  cc?: string[];
  subject: string;
  messageId: string;
  inReplyTo?: string;
  bodyText: string;
}): string {
  const headers = [
    `From: ${input.fromName ? `"${input.fromName}" <${input.fromAddr}>` : input.fromAddr}`,
    `To: ${input.to.join(', ')}`,
    ...(input.cc && input.cc.length > 0 ? [`Cc: ${input.cc.join(', ')}`] : []),
    `Subject: ${input.subject}`,
    `Message-ID: ${input.messageId}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${input.inReplyTo}`] : []),
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
  ];
  return `${headers.join('\r\n')}\r\n\r\n${input.bodyText}\r\n`;
}

export async function parseRawEmail(raw: ArrayBuffer): Promise<ParsedEmail> {
  const parsed = await PostalMime.parse(raw);
  const text = parsed.text ?? '';
  const html = parsed.html ? stripUnsafeHtml(parsed.html) : '';
  const fromName = parsed.from?.name ?? '';
  const attachments: ParsedAttachment[] = (parsed.attachments ?? []).map((item) => {
    const buffer =
      item.content instanceof ArrayBuffer
        ? item.content
        : typeof item.content === 'string'
          ? new TextEncoder().encode(item.content).buffer
          : new Uint8Array(item.content).slice().buffer;
    return {
      filename: item.filename ?? 'attachment',
      mimeType: item.mimeType || 'application/octet-stream',
      content: buffer,
      disposition: item.disposition === 'inline' ? 'inline' : 'attachment',
      contentId: item.contentId ?? null,
    };
  });

  // REGEX: strip head/style/script blocks and tags before deriving plain-text snippet fallback
  const fallbackText =
    text ||
    html
      .replace(/<(head|style|script)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ');

  return {
    fromName,
    subject: parsed.subject ?? '(sem assunto)',
    messageId: parsed.messageId ?? null,
    inReplyTo: parsed.inReplyTo ?? null,
    text,
    html,
    snippet: buildSnippet(fallbackText),
    attachments,
  };
}
