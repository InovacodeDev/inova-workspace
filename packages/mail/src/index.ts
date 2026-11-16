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

export function stripUnsafeHtml(html: string): string {
  // REGEX: remove script/style/iframe/object/embed tags and inline event handlers or javascript: URIs
  return html
    .replace(/<(script|style|iframe|object|embed|form)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|link|meta)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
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

  const fallbackText = text || html.replace(/<[^>]+>/g, ' ');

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
