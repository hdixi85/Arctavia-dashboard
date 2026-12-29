import { q1 } from './db';
import { lastMetaRun, metaCoverage, metaSettings, requestMeta } from './meta-sales';
import { getSteamState, requestSteamAll, steamConfigured, steamCoverageDay } from './steam-financial';

/**
 * „Eladások frissítése” – egy gomb a Steamnek és a Metának (Dani 2026-12-29: „rakattintok egy gombra es akkor az automatikusan lefrissiti”). BIZALMAS, csak admin.
 * Itt csak a kérés indul és az állapot látszik: a Steamet a háttérfolyamat, a Metát Dani gépén a böngésző-bővítmény tölti le.
 */
export type Part = { state: 'fut' | 'kesz' | 'hiba' | 'ki' | 'nincs'; text: string; last: string | null };
export type RefreshState = { steam: Part; wishlist: Part; meta: Part & { /** van összekapcsolt böngésző (nem azt jelenti, hogy a bővítmény fent van) */ installed: boolean; auto: boolean; seenAt: string | null } };

type Run = { started_at: Date; finished_at: Date | null; ok: boolean | null; error: string | null };
const lastRun = (kind: string) => q1<Run>(`SELECT started_at, finished_at, ok, error FROM steam_fin_runs WHERE kind = $1 ORDER BY started_at DESC LIMIT 1`, [kind]);
/** Kérés után, amíg nem indult el vagy még fut: „fut” (10 perc után már nem ígérjük). */
function steamPart(asked: string | null, run: Run | null, last: string | null, none: string): Part {
  const now = Date.now(), waiting = !!asked && (!run || new Date(asked) > run.started_at), running = !!run && !run.finished_at;
  const since = waiting ? new Date(asked!).getTime() : run?.started_at.getTime() ?? 0;
  if ((waiting || running) && now - since < 10 * 60_000) return { state: 'fut', text: waiting ? 'Kérés elküldve, egy percen belül indul.' : 'Letöltés folyamatban…', last };
  if (waiting || running) return { state: 'hiba', text: 'A háttérfolyamat nem fejezte be a letöltést. Próbáld újra.', last };
  if (run?.ok === false) return { state: 'hiba', text: run.error ?? 'A letöltés nem sikerült.', last };
  if (!last) return { state: 'nincs', text: none, last };
  return { state: 'kesz', text: 'Letöltve.', last };
}

export async function refreshState(): Promise<RefreshState> {
  const [st, sale, wl, cov, wlLast, set, mrun, mcov, dev] = await Promise.all([
    getSteamState(), lastRun('sync'), lastRun('wishlist'), steamCoverageDay(), q1<{ d: string | null }>(`SELECT max(date)::text AS d FROM steam_wl_days`),
    metaSettings(), lastMetaRun(), metaCoverage(), q1<{ n: number; seen: string | null }>(`SELECT count(*)::int AS n, max(last_seen_at) AS seen FROM meta_fin_keys WHERE revoked_at IS NULL`),
  ]);
  const nokey: Part = { state: 'ki', text: 'Nincs Steam-kulcs a szerveren.', last: null };
  const steam = steamConfigured() ? steamPart(st.requestedAt, sale, cov, 'A Steam még egyetlen napra sem adott eladási adatot – új „Financial API Group” kulcs kellhet.') : { ...nokey, last: cov };
  const wishlist = steamConfigured() ? steamPart(st.wlRequestedAt, wl, wlLast?.d ?? null, 'Még nincs kívánságlista-adat.') : { ...nokey, last: wlLast?.d ?? null };
  const last = mcov?.last ?? null, installed = (dev?.n ?? 0) > 0, seenAt = dev?.seen ?? null;
  let meta: Part;
  if (mrun?.status === 'kert') {
    const away = Date.now() - new Date(mrun.requested_at).getTime() > 2 * 60_000;
    meta = { state: 'fut', last, text: away ? 'A gépedre vár: kapcsold be, és nyisd meg a böngészőt – utána magától letöltődik.' : 'Kérés elküldve a gépednek…' };
  } else if (mrun?.status === 'fut') meta = { state: 'fut', last, text: 'A géped letölti a Meta-jelentést…' };
  else if (!set.auto) meta = { state: 'ki', last, text: 'Az automatikus Meta-letöltés ki van kapcsolva. Fájlt kézzel is feltölthetsz.' };
  else if (!installed) meta = { state: 'ki', last, text: 'Még nincs összekapcsolt böngésző. Ha a bővítmény már fent van a gépeden, azon a gépen nyomd meg az „Összekapcsolás” gombot; ha még nincs, a Beállítások → Saját eladási adatok oldalon telepítheted.' };
  else if (mrun?.status === 'hiba') meta = { state: 'hiba', last, text: mrun.message ?? 'A letöltés nem sikerült.' };
  else meta = last ? { state: 'kesz', last, text: mrun?.message ?? 'Letöltve.' } : { state: 'nincs', last, text: 'Még nincs Meta-adat.' };
  return { steam, wishlist, meta: { ...meta, installed, auto: set.auto, seenAt } };
}

export async function requestRefresh(by: string) {
  if (steamConfigured()) await requestSteamAll(by);
  await requestMeta(by);
  return refreshState();
}
