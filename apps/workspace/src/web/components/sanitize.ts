import type DOMPurifyModule from 'dompurify';

let cachedSanitizer: typeof DOMPurifyModule | null = null;

const BLANK_PIXEL_DATA_URI =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const ALLOWED_EMAIL_TAGS = [
  'html',
  'head',
  'body',
  'style',
  'title',
  'div',
  'span',
  'p',
  'br',
  'hr',
  'center',
  'table',
  'caption',
  'colgroup',
  'col',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'a',
  'img',
  'picture',
  'source',
  'figure',
  'figcaption',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'blockquote',
  'pre',
  'code',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'del',
  'ins',
  'sub',
  'sup',
  'small',
  'big',
  'font',
  'label',
  'abbr',
  'address',
  'cite',
  'q',
  'mark',
  'article',
  'section',
  'header',
  'footer',
  'main',
  'nav',
  'aside',
];

const ALLOWED_EMAIL_ATTRS = [
  'style',
  'class',
  'id',
  'dir',
  'lang',
  'title',
  'alt',
  'href',
  'target',
  'rel',
  'src',
  'srcset',
  'sizes',
  'width',
  'height',
  'align',
  'valign',
  'bgcolor',
  'background',
  'color',
  'face',
  'size',
  'border',
  'cellpadding',
  'cellspacing',
  'colspan',
  'rowspan',
  'scope',
  'headers',
  'role',
];

const BASE_EMAIL_CSS = [
  '*, *::before, *::after {',
  '  box-sizing: border-box;',
  '}',
  'html {',
  '  margin: 0;',
  '  padding: 0;',
  '  background-color: #ffffff;',
  '  color: #1f1f1f;',
  '  color-scheme: light;',
  '  overflow: hidden;',
  '}',
  'body {',
  '  margin: 0;',
  '  padding: 16px;',
  '  background-color: #ffffff;',
  '  color: #1f1f1f;',
  '  color-scheme: light;',
  '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;',
  '  font-size: 14px;',
  '  line-height: 1.5;',
  '  word-break: break-word;',
  '  overflow-wrap: break-word;',
  '  overflow-x: auto;',
  '  overflow-y: hidden;',
  '}',
  'img {',
  '  max-width: 100%;',
  '  height: auto;',
  '}',
  'table {',
  '  max-width: 100% !important;',
  '}',
  'table[width="100%"], table[style*="width:100%"], table[style*="width: 100%"] {',
  '  width: 100% !important;',
  '  table-layout: fixed !important;',
  '}',
  'td, th {',
  '  max-width: 100%;',
  '  overflow-wrap: break-word;',
  '  word-break: break-word;',
  '}',
  'a {',
  '  color: #1a73e8;',
  '}',
  'blockquote {',
  '  margin: 8px 0;',
  '  padding-left: 12px;',
  '  border-left: 2px solid #dadce0;',
  '  color: #5f6368;',
  '}',
  'pre {',
  '  white-space: pre-wrap;',
  '  word-break: break-word;',
  '}',
].join('\n');

async function ensureDomPurify() {
  if (cachedSanitizer) {
    return cachedSanitizer;
  }
  const mod = await import('dompurify');
  cachedSanitizer = mod.default;
  return cachedSanitizer;
}

function sanitizeEmailCss(
  css: string,
  allowExternalImages: boolean,
): { css: string; blocked: boolean } {
  let blocked = false;
  let cleaned = css
    .replace(/@import\b[^;]*(?:;|$)/gi, '')
    .replace(/expression\s*\(/gi, 'invalid(')
    .replace(/behavior\s*:/gi, 'invalid:')
    .replace(/-moz-binding\s*:/gi, 'invalid:')
    .replace(/(?:javascript|vbscript)\s*:/gi, 'invalid:');

  if (!allowExternalImages && /url\(\s*['"]?\s*https?:/i.test(cleaned)) {
    blocked = true;
    cleaned = cleaned.replace(/url\(\s*['"]?\s*https?:\/\/[^)]*\)/gi, 'none');
  }

  return { css: cleaned, blocked };
}

function sanitizeInlineStyleValue(
  rawStyle: string,
  allowExternalImages: boolean,
): { style: string; blocked: boolean } {
  let blocked = false;
  let cleaned = rawStyle
    .replace(/expression\s*\(/gi, 'invalid(')
    .replace(/behavior\s*:/gi, 'invalid:')
    .replace(/-moz-binding\s*:/gi, 'invalid:')
    .replace(/(?:javascript|vbscript)\s*:/gi, 'invalid:')
    .replace(/position\s*:\s*fixed/gi, 'position: relative');

  if (!allowExternalImages && /url\(\s*['"]?\s*https?:/i.test(cleaned)) {
    blocked = true;
    cleaned = cleaned.replace(/url\(\s*['"]?\s*https?:\/\/[^)]*\)/gi, 'none');
  }

  return { style: cleaned, blocked };
}

function isSafeLinkHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed, 'https://localhost');
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function parsePixelSize(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number.parseInt(raw.replace(/px$/i, '').trim(), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function prepareSafeEmailDocument(options: {
  html: string;
  allowExternalImages: boolean;
}): Promise<{ srcDoc: string; hasBlockedExternalImages: boolean }> {
  const DOMPurify = await ensureDomPurify();
  const cleanHtmlString = DOMPurify.sanitize(options.html, {
    WHOLE_DOCUMENT: true,
    ALLOWED_TAGS: ALLOWED_EMAIL_TAGS,
    ALLOWED_ATTR: ALLOWED_EMAIL_ATTRS,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: [
      'script',
      'iframe',
      'object',
      'embed',
      'form',
      'input',
      'textarea',
      'button',
      'select',
      'option',
      'meta',
      'base',
      'link',
      'svg',
      'math',
    ],
    FORBID_ATTR: ['srcdoc'],
  });

  const parser = new DOMParser();
  const parsedDoc = parser.parseFromString(cleanHtmlString, 'text/html');
  const htmlRoot = parsedDoc.documentElement;
  let blockedExternalImages = false;

  for (const styleEl of htmlRoot.querySelectorAll('style')) {
    const { css, blocked } = sanitizeEmailCss(
      styleEl.textContent ?? '',
      options.allowExternalImages,
    );
    if (blocked) blockedExternalImages = true;
    styleEl.textContent = css;
  }

  for (const styledEl of htmlRoot.querySelectorAll('[style]')) {
    const rawStyle = styledEl.getAttribute('style') ?? '';
    const { style, blocked } = sanitizeInlineStyleValue(rawStyle, options.allowExternalImages);
    if (blocked) blockedExternalImages = true;
    styledEl.setAttribute('style', style);
  }

  for (const anchor of htmlRoot.querySelectorAll('a, area')) {
    const href = anchor.getAttribute('href');
    if (href && !isSafeLinkHref(href)) {
      anchor.removeAttribute('href');
    }
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer');
  }

  if (!options.allowExternalImages) {
    for (const bgEl of htmlRoot.querySelectorAll('[background]')) {
      const bg = bgEl.getAttribute('background') ?? '';
      if (/^https?:/i.test(bg.trim())) {
        blockedExternalImages = true;
        bgEl.removeAttribute('background');
      }
    }

    for (const sourceEl of htmlRoot.querySelectorAll('source[srcset]')) {
      const srcset = sourceEl.getAttribute('srcset') ?? '';
      if (/https?:/i.test(srcset)) {
        blockedExternalImages = true;
        sourceEl.removeAttribute('srcset');
      }
    }

    for (const img of htmlRoot.querySelectorAll('img')) {
      const src = (img.getAttribute('src') ?? '').trim();
      const srcset = (img.getAttribute('srcset') ?? '').trim();
      if (/^https?:/i.test(src) || /https?:/i.test(srcset)) {
        blockedExternalImages = true;
        img.removeAttribute('srcset');
        img.setAttribute('src', BLANK_PIXEL_DATA_URI);

        const width = parsePixelSize(img.getAttribute('width'));
        const height = parsePixelSize(img.getAttribute('height'));
        const currentStyle = img.getAttribute('style') ?? '';
        if ((width !== null && width <= 3) || (height !== null && height <= 3)) {
          img.setAttribute('style', `${currentStyle}; display: none !important;`);
        } else {
          img.setAttribute(
            'style',
            `${currentStyle}; background: #f8fafc; border: 1px dashed #cbd5e1; color: #64748b;`,
          );
        }
      }
    }
  }

  const headEl = parsedDoc.head;
  const baseStyleEl = parsedDoc.createElement('style');
  baseStyleEl.textContent = BASE_EMAIL_CSS;
  headEl.insertBefore(baseStyleEl, headEl.firstChild);

  const baseTargetEl = parsedDoc.createElement('base');
  baseTargetEl.setAttribute('target', '_blank');
  headEl.insertBefore(baseTargetEl, headEl.firstChild);

  const cspMetaEl = parsedDoc.createElement('meta');
  cspMetaEl.setAttribute('http-equiv', 'Content-Security-Policy');
  const imgSrcDirective = options.allowExternalImages
    ? "img-src data: blob: 'self' https: http:;"
    : "img-src data: blob: 'self';";
  cspMetaEl.setAttribute(
    'content',
    `default-src 'none'; script-src 'none'; object-src 'none'; form-action 'none'; base-uri 'self'; style-src 'unsafe-inline'; font-src data: https:; ${imgSrcDirective}`,
  );
  headEl.insertBefore(cspMetaEl, headEl.firstChild);

  const charsetMetaEl = parsedDoc.createElement('meta');
  charsetMetaEl.setAttribute('charset', 'utf-8');
  headEl.insertBefore(charsetMetaEl, headEl.firstChild);

  return {
    srcDoc: `<!DOCTYPE html>${htmlRoot.outerHTML}`,
    hasBlockedExternalImages: blockedExternalImages,
  };
}

function appendLinkifiedLine(parent: HTMLElement, line: string): void {
  const urlPattern = /(https?:\/\/[^\s<>"')]+|mailto:[^\s<>"')]+)/gi;
  let lastIndex = 0;
  let match = urlPattern.exec(line);
  while (match !== null) {
    const start = match.index;
    if (start > lastIndex) {
      parent.appendChild(document.createTextNode(line.slice(lastIndex, start)));
    }
    const rawUrl = match[0];
    const anchor = document.createElement('a');
    anchor.href = rawUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.textContent = rawUrl;
    parent.appendChild(anchor);
    lastIndex = start + rawUrl.length;
    match = urlPattern.exec(line);
  }
  if (lastIndex < line.length) {
    parent.appendChild(document.createTextNode(line.slice(lastIndex)));
  }
}

export function renderPlainTextEmail(container: HTMLElement, text: string): void {
  container.replaceChildren();
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let quoteBlock: HTMLQuoteElement | null = null;

  for (const line of lines) {
    if (line.startsWith('>')) {
      if (!quoteBlock) {
        quoteBlock = document.createElement('blockquote');
        container.appendChild(quoteBlock);
      }
      const lineDiv = document.createElement('div');
      const stripped = line.replace(/^>\s?/, '');
      if (stripped) {
        appendLinkifiedLine(lineDiv, stripped);
      } else {
        lineDiv.appendChild(document.createElement('br'));
      }
      quoteBlock.appendChild(lineDiv);
      continue;
    }

    quoteBlock = null;
    const lineDiv = document.createElement('div');
    if (line) {
      appendLinkifiedLine(lineDiv, line);
    } else {
      lineDiv.appendChild(document.createElement('br'));
    }
    container.appendChild(lineDiv);
  }
}
