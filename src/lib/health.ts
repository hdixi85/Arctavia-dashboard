import { q } from './db';

/**
 * A futó változat és a háttérfeldolgozó életjele – ebből látja a figyelés, hogy egy élesítés tényleg elindult-e
 * (2026-12-27: egy összevonás után a Render nem indított telepítést, és ez csak percekkel később, kézzel derült ki).
 * Nyilvános végpont adja vissza, ezért csak rövid változatszám és igen / nem lehet benne, üzleti adat soha.
 */
export const shortSha = (s: string | null | undefined): string | null => (/^[0-9a-f]{7,40}$/i.test(s ?? '') ? s!.slice(0, 7).toLowerCase() : null);
export const runningVersion = () => shortSha(process.env.RENDER_GIT_COMMIT);

/** A worker életjele legfeljebb ennyi perces (a szinkron-ütem 5 perc is lehet). */
export const WORKER_FRESH_MIN = 15;
export type Health = { ok: boolean; version: string | null; worker: { version: string | null; fresh: boolean } };

export async function health(now = new Date()): Promise<Health> {
  const rows = await q<{ key: string; value: unknown }>(`SELECT key, value FROM app_settings WHERE key IN ('worker.heartbeat', 'worker.version')`);
  const v = (k: string) => { const x = rows.find((r) => r.key === k)?.value; return typeof x === 'string' ? x : null; };
  const hb = v('worker.heartbeat');
  const age = hb ? now.getTime() - new Date(hb).getTime() : NaN;
  return { ok: true, version: runningVersion(), worker: { version: shortSha(v('worker.version')), fresh: Number.isFinite(age) && age <= WORKER_FRESH_MIN * 60_000 } };
}
