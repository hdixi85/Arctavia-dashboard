'use client';
/** Ennyit vár egy lekérés (GET) a szerverre; utána „nem válaszol” hibát adunk, nem várunk a végtelenségig. */
export const GET_TIMEOUT_MS = 30_000;
export const NO_ANSWER = 'Nem jött válasz a szervertől. Nézd meg a netkapcsolatot, és próbáld újra.';

/**
 * Soha nem dob hibát (Dani 2027-01-01: „Ez nem tolt be”): megszakadt kapcsolatnál és időtúllépésnél ok = false, status = 0 és olvasható hibaszöveg.
 * Korábban a dobott hiba miatt az ablak örökre „betöltése…” vagy „Küldés…” állapotban maradt.
 * Módosító kérésnek nincs alapértelmezett időkorlátja, és status = 0-nál nem tudni, hogy a szerver elvégezte-e – ezt a hívó mondja ki.
 */
export async function api<T = unknown>(url: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', body?: unknown, timeoutMs = method === 'GET' ? GET_TIMEOUT_MS : 0): Promise<{ ok: boolean; status: number; data: T }> {
  const ctl = new AbortController();
  const t = timeoutMs ? setTimeout(() => ctl.abort(), timeoutMs) : undefined;
  try {
    const r = await fetch(url, {
      method, credentials: 'same-origin', cache: 'no-store', signal: ctl.signal,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const text = await r.text();   // a félbeszakadt válasz is megszakadt kapcsolat, nem üres siker
    let data: unknown = null;
    try { data = JSON.parse(text); } catch { data = null; }
    return { ok: r.ok, status: r.status, data: data as T };
  } catch {
    return { ok: false, status: 0, data: { error: NO_ANSWER } as T };
  } finally { clearTimeout(t); }
}

/** Kliensoldali idempotencia-kulcs (egy megerősítő ablakhoz egy kulcs). */
export function newKey(prefix = 'k'): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}
