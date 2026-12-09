import { authHeaders } from '../auth/session.ts';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  requestId?: string;
  constructor(status: number, body: { error?: string; message?: string; details?: unknown; requestId?: string }) {
    super(body.message || body.error || `Request failed (${status})`);
    this.status = status;
    this.code = body.error ?? 'error';
    this.details = body.details;
    this.requestId = body.requestId;
  }
}

/** Set by the store: a 401 on a signed-in session ends it (disabled, revoked or expired). */
let onUnauthorized: ((e: ApiError) => void) | null = null;
export function setUnauthorizedHandler(fn: (e: ApiError) => void) {
  onUnauthorized = fn;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; query?: Record<string, string | undefined> } = {}): Promise<T> {
  const qs = init.query
    ? '?' + new URLSearchParams(Object.entries(init.query).filter(([, v]) => v !== undefined && v !== '') as [string, string][])
    : '';
  const res = await fetch(`/api${path}${qs === '?' ? '' : qs}`, {
    method: init.method ?? 'GET',
    headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(await authHeaders()) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = new ApiError(res.status, data ?? {});
    if (res.status === 401 && path !== '/me') onUnauthorized?.(err);
    throw err;
  }
  return data as T;
}
