import type DOMPurifyModule from 'dompurify';

type SetHtmlElement = HTMLElement & {
  setHTML?: (input: string) => void;
};

let cachedSanitizer: typeof DOMPurifyModule | null = null;

async function ensureDomPurify() {
  if (cachedSanitizer) {
    return cachedSanitizer;
  }
  const mod = await import('dompurify');
  cachedSanitizer = mod.default;
  return cachedSanitizer;
}

export async function renderSafeEmailHtml(options: {
  container: HTMLElement;
  html: string;
  fallbackText: string;
  allowExternalImages: boolean;
}): Promise<boolean> {
  const { container, html, fallbackText, allowExternalImages } = options;

  if (!html.trim()) {
    container.textContent = fallbackText;
    return false;
  }

  let blockedExternalImages = false;
  const processedHtml = allowExternalImages
    ? html
    : html.replace(/<img\b([^>]*?)src\s*=\s*(["'])(https?:\/\/[^"']+)\2([^>]*)>/gi, () => {
        blockedExternalImages = true;
        return '<span class="inline-block rounded px-2 py-0.5 text-label-sm bg-bg-sunken text-text-tertiary border border-border-subtle">[Imagem externa bloqueada]</span>';
      });

  const el = container as SetHtmlElement;
  if (typeof el.setHTML === 'function') {
    el.setHTML(processedHtml);
  } else {
    const DOMPurify = await ensureDomPurify();
    container.innerHTML = DOMPurify.sanitize(processedHtml, {
      ALLOW_ARIA_ATTR: false,
      ALLOW_DATA_ATTR: false,
      KEEP_CONTENT: false,
    });
  }

  for (const anchor of container.querySelectorAll('a')) {
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer');
  }

  return blockedExternalImages;
}
