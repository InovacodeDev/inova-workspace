export type CalendarProvider = 'local' | 'google' | 'apple' | 'samsung' | 'outlook' | 'other';

export type ExternalCalendarProvider = Exclude<CalendarProvider, 'local'>;

export type CalendarSourceType = 'local' | 'ics_url' | 'ics_file';

export type CalendarSyncStatus = 'idle' | 'ok' | 'error';

export type CalendarUrlErrorCode =
  | 'invalid_url'
  | 'unsupported_protocol'
  | 'credentials_not_allowed'
  | 'port_not_allowed'
  | 'blocked_host'
  | 'too_many_redirects'
  | 'payload_too_large'
  | 'fetch_failed';

export class CalendarUrlValidationError extends Error {
  readonly code: CalendarUrlErrorCode;

  constructor(code: CalendarUrlErrorCode, message: string) {
    super(message);
    this.name = 'CalendarUrlValidationError';
    this.code = code;
  }
}

export const MAX_ICS_BYTES = 5 * 1024 * 1024;
export const DEFAULT_ICS_FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECT_HOPS = 3;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.localdomain'];

// REGEX: matches numeric-only or hex/octal IPv4 encodings used to bypass literal IP checks
const NUMERIC_OR_HEX_HOST_PATTERN = /^(?:\d+|0x[0-9a-f]+)$/i;

function parseIpv4Octets(hostname: string): [number, number, number, number] | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      return null;
    }
    nums.push(value);
  }
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

function isBlockedIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && octets[2] === 0) return true;
  if (a === 192 && b === 0 && octets[2] === 2) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && octets[2] === 100) return true;
  if (a === 203 && b === 0 && octets[2] === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpv6(rawHost: string): boolean {
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  if (!host.includes(':')) {
    return false;
  }
  const lower = host.toLowerCase();
  if (lower === '::' || lower === '::1' || lower === '0:0:0:0:0:0:0:1') {
    return true;
  }
  if (
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb') ||
    lower.startsWith('ff') ||
    lower.startsWith('::ffff:')
  ) {
    return true;
  }
  return true;
}

export function normalizeAndValidateCalendarUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new CalendarUrlValidationError('invalid_url', 'URL da agenda inválida.');
  }

  let candidate = trimmed;
  if (/^webcals?:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^webcals?:\/\//i, 'https://');
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new CalendarUrlValidationError('invalid_url', 'URL da agenda malformada.');
  }

  if (parsed.protocol !== 'https:') {
    throw new CalendarUrlValidationError(
      'unsupported_protocol',
      'Apenas links https:// ou webcal:// são permitidos.',
    );
  }

  if (parsed.username || parsed.password) {
    throw new CalendarUrlValidationError(
      'credentials_not_allowed',
      'Credenciais embutidas na URL não são permitidas.',
    );
  }

  if (parsed.port !== '' && parsed.port !== '443') {
    throw new CalendarUrlValidationError(
      'port_not_allowed',
      'Apenas a porta HTTPS padrão (443) é permitida.',
    );
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.') || BLOCKED_HOSTNAMES.has(host)) {
    throw new CalendarUrlValidationError('blocked_host', 'Host da agenda não permitido.');
  }

  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new CalendarUrlValidationError('blocked_host', 'Host interno não permitido.');
  }

  if (NUMERIC_OR_HEX_HOST_PATTERN.test(host)) {
    throw new CalendarUrlValidationError('blocked_host', 'Endereço numérico não permitido.');
  }

  if (isBlockedIpv6(parsed.hostname)) {
    throw new CalendarUrlValidationError('blocked_host', 'Endereço IPv6 direto não permitido.');
  }

  const octets = parseIpv4Octets(host);
  if (octets && isBlockedIpv4(octets)) {
    throw new CalendarUrlValidationError('blocked_host', 'Endereço IP privado não permitido.');
  }

  return parsed;
}

export function detectCalendarProvider(input: {
  url?: string | null;
  prodId?: string | null;
}): ExternalCalendarProvider {
  const urlLower = (input.url ?? '').toLowerCase();
  const prodLower = (input.prodId ?? '').toLowerCase();

  if (
    urlLower.includes('calendar.google.com') ||
    urlLower.includes('google.com/calendar') ||
    prodLower.includes('google')
  ) {
    return 'google';
  }

  if (
    urlLower.includes('icloud.com') ||
    urlLower.includes('apple.com') ||
    urlLower.includes('me.com') ||
    urlLower.includes('mac.com') ||
    prodLower.includes('apple') ||
    prodLower.includes('icloud')
  ) {
    return 'apple';
  }

  if (
    urlLower.includes('samsung.com') ||
    urlLower.includes('samsungcloud.com') ||
    prodLower.includes('samsung')
  ) {
    return 'samsung';
  }

  if (
    urlLower.includes('outlook.live.com') ||
    urlLower.includes('outlook.office') ||
    urlLower.includes('office365.com') ||
    urlLower.includes('microsoft.com') ||
    prodLower.includes('microsoft') ||
    prodLower.includes('outlook') ||
    prodLower.includes('exchange')
  ) {
    return 'outlook';
  }

  return 'other';
}

export function maskCalendarSourceUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  try {
    const normalized = normalizeAndValidateCalendarUrl(rawUrl);
    return `https://${normalized.hostname}/•••`;
  } catch {
    return 'https://•••';
  }
}

async function readResponseTextWithLimit(response: Response, maxBytes: number): Promise<string> {
  const contentLength = response.headers.get('content-length');
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new CalendarUrlValidationError(
        'payload_too_large',
        'O arquivo da agenda excede o limite máximo de 5 MB.',
      );
    }
  }

  if (!response.body) {
    const text = await response.text();
    const byteLength = new TextEncoder().encode(text).byteLength;
    if (byteLength > maxBytes) {
      throw new CalendarUrlValidationError(
        'payload_too_large',
        'O arquivo da agenda excede o limite máximo de 5 MB.',
      );
    }
    return text;
  }

  const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      const chunk = step.value;
      if (chunk instanceof Uint8Array) {
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel();
          throw new CalendarUrlValidationError(
            'payload_too_large',
            'O arquivo da agenda excede o limite máximo de 5 MB.',
          );
        }
        chunks.push(chunk);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

export interface FetchCalendarIcsResult {
  notModified: boolean;
  icsText: string;
  etag: string | null;
  finalUrl: string;
  finalHost: string;
}

export async function fetchCalendarIcs(
  rawUrl: string,
  options?: {
    etag?: string | null;
    fetcher?: typeof fetch;
    maxBytes?: number;
    timeoutMs?: number;
  },
): Promise<FetchCalendarIcsResult> {
  const fetcher = options?.fetcher ?? globalThis.fetch;
  const maxBytes = options?.maxBytes ?? MAX_ICS_BYTES;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_ICS_FETCH_TIMEOUT_MS;

  let currentUrl = normalizeAndValidateCalendarUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const headers = new Headers({
      Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
      'User-Agent': 'InovaMailCalendarSync/1.0 (+https://mail.inovacode.dev)',
    });
    if (options?.etag) {
      headers.set('If-None-Match', options.etag);
    }

    let response: Response;
    try {
      response = await fetcher(currentUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error: unknown) {
      if (error instanceof CalendarUrlValidationError) {
        throw error;
      }
      throw new CalendarUrlValidationError(
        'fetch_failed',
        'Não foi possível conectar ao servidor da agenda externa.',
      );
    }

    if (response.status === 304) {
      return {
        notModified: true,
        icsText: '',
        etag: response.headers.get('etag') ?? options?.etag ?? null,
        finalUrl: currentUrl.toString(),
        finalHost: currentUrl.hostname,
      };
    }

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_REDIRECT_HOPS) {
        throw new CalendarUrlValidationError(
          'too_many_redirects',
          'A URL da agenda excedeu o limite de redirecionamentos.',
        );
      }
      const resolvedNext = new URL(location, currentUrl).toString();
      currentUrl = normalizeAndValidateCalendarUrl(resolvedNext);
      continue;
    }

    if (!response.ok) {
      throw new CalendarUrlValidationError(
        'fetch_failed',
        `O provedor externo retornou erro HTTP ${response.status}.`,
      );
    }

    const icsText = await readResponseTextWithLimit(response, maxBytes);
    return {
      notModified: false,
      icsText,
      etag: response.headers.get('etag'),
      finalUrl: currentUrl.toString(),
      finalHost: currentUrl.hostname,
    };
  }

  throw new CalendarUrlValidationError(
    'too_many_redirects',
    'A URL da agenda excedeu o limite de redirecionamentos.',
  );
}
