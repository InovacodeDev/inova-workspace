export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(options: { message: string; status: number; code?: string }) {
    super(options.message);
    this.status = options.status;
    this.code = options.code;
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: string;
      code?: string;
    } | null;
    throw new ApiError({
      message: payload?.error ?? `Erro HTTP ${response.status}`,
      status: response.status,
      code: payload?.code,
    });
  }

  const data: T = await response.json();
  return data;
}
