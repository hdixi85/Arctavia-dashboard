'use client';
export async function api<T = unknown>(url: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', body?: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  const r = await fetch(url, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  let data: unknown = null;
  try { data = await r.json(); } catch { data = null; }
  return { ok: r.ok, status: r.status, data: data as T };
}

/** Kliensoldali idempotencia-kulcs (egy megerősítő ablakhoz egy kulcs). */
export function newKey(prefix = 'k'): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}
