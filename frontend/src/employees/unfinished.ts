import { authHeaders } from '../auth/session.ts';

/**
 * Registrations open in the form that are not a draft yet (draftMissing – 10 Dec 2026). Going back,
 * leaving the form or closing the tab deletes one at once, so nothing is stored.
 *
 * Kept in this small module of its own: the form counts itself in and out here, and a form that
 * unmounts only for a moment (React's development double mount, a hot reload of the page code)
 * is back before the discard is due – so only a real leave deletes.
 */
const open = new Map<string, number>();

export function holdOpen(id: string): () => void {
  open.set(id, (open.get(id) ?? 0) + 1);
  return () => open.set(id, (open.get(id) ?? 1) - 1);
}

export const isOpen = (id: string) => (open.get(id) ?? 0) > 0;

/** Ready-made sign-in headers, for a delete sent while the tab closes (no time to fetch a token). */
let headers: Record<string, string> = {};
export async function primeHeaders(): Promise<void> {
  headers = await authHeaders();
}

/** Delete as the tab closes: `keepalive` lets the request finish after the page is gone. */
export function discardOnClose(id: string, reason: string): void {
  void fetch(`/api/employees/${id}`, {
    method: 'DELETE',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ reason }),
  }).catch(() => undefined); // the nightly clean-up removes it otherwise
}
