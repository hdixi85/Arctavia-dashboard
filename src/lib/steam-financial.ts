import { createHash } from 'node:crypto';
import { audit } from './audit';
import { q, q1, tx } from './db';

/**
 * Leírás 15.1 – saját Steam-eladások automatikus napi letöltése (BIZALMAS, csak admin).
 * Forrás: Steamworks IPartnerFinancialsService (partner.steamgames.com/doc/webapi/IPartnerFinancialsService, ellenőrizve 2026-12-11):
 *  - GET https://partner.steam-api.com/IPartnerFinancialsService/<Method>/v001/?key=…
 *  - GetChangedDatesForPartner(highwatermark) → dates[] (csendes-óceáni idő), result_highwatermark (következő futáshoz);
 *  - GetDetailedSales(date, highwatermark_id) → results[], max_id; ha max_id == a küldött highwatermark_id, a nap kész;
 *  - egy nap újbóli megjelenése nem hiba: a helyi sorait töröljük és újratöltjük.
 * A kulcs csak a szerver környezetéből jön (STEAM_FINANCIAL_API_KEY); naplóba, hibaüzenetbe, adatbázisba nem kerül.
 * Nem találunk ki adatot: ami nincs a válaszban, az null.
 */
const BASE = 'https://partner.steam-api.com/IPartnerFinancialsService';
const MAX_ATTEMPTS = 5;
const MAX_PAGES_PER_DATE = 500;

export const steamKey = () => process.env.STEAM_FINANCIAL_API_KEY?.trim() ?? '';
type Fetcher = (url: string) => Promise<{ status: number; json: () => Promise<unknown> }>;
let testFetch: Fetcher | null = null;
let testDelay: number | null = null;
export function setSteamFetchForTests(f: Fetcher | null) { testFetch = f; testDelay = f ? 0 : null; }
export const steamConfigured = () => !!(testFetch || steamKey());

export class SteamError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'SteamError'; }
}
/** A hibaüzenetből a kulcs mindig kikerül (az URL-ben van). */
const clean = (s: string) => { const k = steamKey(); return (k ? s.split(k).join('•••') : s).replace(/key=[^&\s]+/g, 'key=•••').slice(0, 300); };

async function call(method: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const key = steamKey();
  if (!testFetch && !key) throw new SteamError('NO_KEY', 'Nincs beállítva a STEAM_FINANCIAL_API_KEY a szerveren (Render → Environment).');
  const url = `${BASE}/${method}/v001/?${new URLSearchParams({ key: key || 'TEST', ...params })}`;
  let r: { status: number; json: () => Promise<unknown> };
  try {
    r = testFetch ? await testFetch(url) : await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { accept: 'application/json' } });
  } catch (e) {
    throw new SteamError('NETWORK', `A Steam nem érhető el: ${clean((e as Error).message)}`);
  }
  if (r.status === 401 || r.status === 403) throw new SteamError('FORBIDDEN', `A Steam elutasította a kulcsot (HTTP ${r.status}). Ellenőrizd, hogy a kulcsnál be van-e jelölve a „Financial” jog, és hogy a kulcs pontosan van-e bemásolva. Ha igen, a Steam leírása szerint külön „Financial API Group” kulcs kellhet.`);
  if (r.status === 429) throw new SteamError('RATE', 'A Steam túl sok kérést jelzett (HTTP 429) – később újrapróbáljuk.');
  if (r.status !== 200) throw new SteamError('HTTP', `A Steam hibát adott (HTTP ${r.status}).`);
  const j = (await r.json().catch(() => null)) as { response?: Record<string, unknown> } | null;
  if (!j || typeof j !== 'object' || !j.response || typeof j.response !== 'object') throw new SteamError('FORMAT', 'A Steam válasza nem a várt formátumú.');
  return j.response;
}
const pause = (ms: number) => new Promise((res) => setTimeout(res, testDelay ?? ms));

// ---------------------------------------------------------------------------------------------
// Beállítás (app_settings 'steam_financial'): highwatermark, kézi kérés, utolsó siker – titok nincs benne
// ---------------------------------------------------------------------------------------------
type State = { highwatermark: string; requestedAt: string | null; lastSuccessAt: string | null; wlRequestedAt: string | null };
const DEFAULT: State = { highwatermark: '0', requestedAt: null, lastSuccessAt: null, wlRequestedAt: null };
export async function getSteamState(): Promise<State> {
  const r = await q1<{ value: Partial<State> }>(`SELECT value FROM app_settings WHERE key = 'steam_financial'`);
  return { ...DEFAULT, ...(r?.value ?? {}) };
}
async function setState(patch: Partial<State>, c?: { query: (s: string, p: unknown[]) => Promise<unknown> }) {
  const sql = `INSERT INTO app_settings (key, value, updated_at) VALUES ('steam_financial', $1, now())
    ON CONFLICT (key) DO UPDATE SET value = app_settings.value || EXCLUDED.value, updated_at = now()`;
  if (c) await c.query(sql, [JSON.stringify(patch)]); else await q(sql, [JSON.stringify(patch)]);
}

// ---------------------------------------------------------------------------------------------
// Sorok normalizálása
// ---------------------------------------------------------------------------------------------
const arr = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x : x && typeof x === 'object' ? [x] : []) as Record<string, unknown>[];
const int = (x: unknown): number | null => { const n = typeof x === 'string' && x.trim() !== '' ? Number(x) : typeof x === 'number' ? x : NaN; return Number.isFinite(n) ? Math.trunc(n) : null; };
const big = (x: unknown): string | null => (typeof x === 'number' && Number.isFinite(x) ? String(Math.trunc(x)) : typeof x === 'string' && /^-?\d+$/.test(x.trim()) ? x.trim() : null);
const usd = (x: unknown): string | null => { const s = typeof x === 'number' ? String(x) : typeof x === 'string' ? x.trim() : ''; return /^-?\d+(\.\d+)?$/.test(s) ? s : null; };
const str = (x: unknown, n = 64): string | null => (typeof x === 'string' && x !== '' ? x.slice(0, n) : null);
/** A Steam szerinti „Unique Identifying Fields” – ezekből képzett kulcs azonosít egy sort egy napon belül. */
const UNIQUE = ['partnerid', 'date', 'line_item_type', 'packageid', 'bundleid', 'appid', 'game_item_id', 'package_sale_type', 'key_request_id', 'platform', 'country_code', 'base_price', 'sale_price', 'currency', 'combined_discount_id', 'primary_appid'];
export function rowKey(r: Record<string, unknown>) {
  return createHash('sha256').update(JSON.stringify(UNIQUE.map((k) => (r[k] === undefined || r[k] === null ? null : String(r[k]))))).digest('hex');
}
export const normDate = (s: string) => { const m = /^(\d{4})[-/]?(\d{2})[-/]?(\d{2})$/.exec(s.trim()); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };

type Row = Record<string, unknown>;
function toRow(r: Row) {
  return [rowKey(r), int(r.partnerid), str(r.line_item_type), big(r.packageid), big(r.bundleid), big(r.appid), big(r.primary_appid), int(r.game_item_id), str(r.package_sale_type),
    big(r.key_request_id), str(r.platform), str(r.country_code, 8), big(r.base_price), big(r.sale_price), str(r.currency, 3), int(r.combined_discount_id),
    int(r.gross_units_sold), int(r.gross_units_returned), usd(r.gross_sales_usd), usd(r.gross_returns_usd), usd(r.net_tax_usd), int(r.gross_units_activated),
    int(r.net_units_sold), usd(r.net_sales_usd), usd(r.avg_sale_price_usd), int(r.view_grant_partnerid), int(r.additional_revenue_share_tier)];
}
const COLS = 'row_key, partnerid, line_item_type, packageid, bundleid, appid, primary_appid, game_item_id, package_sale_type, key_request_id, platform, country_code, base_price, sale_price, currency, combined_discount_id, gross_units_sold, gross_units_returned, gross_sales_usd, gross_returns_usd, net_tax_usd, gross_units_activated, net_units_sold, net_sales_usd, avg_sale_price_usd, view_grant_partnerid, revenue_share_tier';

// ---------------------------------------------------------------------------------------------
// Kapcsolat-ellenőrzés (Admin gomb) – nem ment semmit, nem lépteti a highwatermarkot
// ---------------------------------------------------------------------------------------------
export async function checkSteamConnection(by: string): Promise<{ ok: boolean; message: string }> {
  const run = await q1<{ id: string }>(`INSERT INTO steam_fin_runs (kind, requested_by) VALUES ('check', $1) RETURNING id`, [by]);
  try {
    const s = await getSteamState();
    const res = await call('GetChangedDatesForPartner', { highwatermark: s.highwatermark });
    const n = Array.isArray(res.dates) ? res.dates.length : 0;
    await q(`UPDATE steam_fin_runs SET finished_at = now(), ok = true, calls = 1 WHERE id = $1`, [run!.id]);
    await audit({ userId: by, action: 'steam_fin_checked', entityType: 'settings', entityId: 'steam_financial', details: { ok: true } });
    if (s.highwatermark === '0' && n === 0) return { ok: false, message: NO_DATA_HELP };
    return { ok: true, message: s.highwatermark === '0' ? `A kulcs működik. A Steam ${n} napra jelez eladási adatot – a „Letöltés most” gombbal (vagy a napi futással) töltjük le.` : `A kulcs működik. Új vagy változott nap: ${n}.` };
  } catch (e) {
    const msg = e instanceof SteamError ? e.message : clean((e as Error).message);
    await q(`UPDATE steam_fin_runs SET finished_at = now(), ok = false, calls = 1, error = $2 WHERE id = $1`, [run!.id, msg]);
    await audit({ userId: by, action: 'steam_fin_checked', entityType: 'settings', entityId: 'steam_financial', details: { ok: false } });
    return { ok: false, message: msg };
  }
}

/** A Steam leírása szerint (IPartnerFinancialsService, ellenőrizve 2026-12-18) az eladási adathoz külön „Financial API Group” kulcs kell. */
export const NO_DATA_HELP = 'A Steam elfogadta a kulcsot, de egyetlen napra sem ad eladási adatot. Valószínű ok: ez nem „Financial API Group” kulcs. A Steam leírása szerint: Steamworks → Users & Permissions → Manage Groups → új „Financial API Group” csoport; a kulcs az új csoport oldalán jelenik meg. Ezt írd be a Renderbe (web + worker) a STEAM_FINANCIAL_API_KEY helyére, majd nyomd meg a „Teljes újratöltés az elejétől” gombot.';

/** Teljes újratöltés (Admin): a highwatermark 0-ra áll, így a Steam minden napot újra jelez (pl. kulcscsere után). Adatot nem töröl – a napok letöltéskor cserélődnek. */
export async function restartSteamSync(by: string) {
  await setState({ highwatermark: '0', requestedAt: new Date().toISOString() });
  await audit({ userId: by, action: 'steam_fin_restart', entityType: 'settings', entityId: 'steam_financial' });
}

/** Kézi „Letöltés most”: a worker a következő percben elindítja. */
export async function requestSteamSync(by: string) {
  await setState({ requestedAt: new Date().toISOString() });
  await audit({ userId: by, action: 'steam_fin_sync_requested', entityType: 'settings', entityId: 'steam_financial' });
}

/** „Eladások frissítése” gomb: eladás ÉS kívánságlista a következő percben. Ha egy percen belül már kérték, nem kérjük újra. */
export async function requestSteamAll(by: string) {
  const s = await getSteamState();
  if (s.wlRequestedAt && Date.now() - new Date(s.wlRequestedAt).getTime() < 60_000) return;
  const at = new Date().toISOString();
  await setState({ requestedAt: at, wlRequestedAt: at });
  await audit({ userId: by, action: 'steam_fin_sync_requested', entityType: 'settings', entityId: 'steam_financial', details: { wishlist: true } });
}

/** Kell-e most futni: kézi kérés, várakozó nap (10 percenként újra), vagy 23 órája nem volt sikeres futás. */
export async function steamSyncDue(now = new Date()): Promise<boolean> {
  if (!steamConfigured()) return false;
  const s = await getSteamState();
  const last = await q1<{ started_at: Date; ok: boolean | null }>(`SELECT started_at, ok FROM steam_fin_runs WHERE kind = 'sync' ORDER BY started_at DESC LIMIT 1`);
  if (s.requestedAt && (!last || new Date(s.requestedAt) > last.started_at)) return true;
  const since = last ? now.getTime() - last.started_at.getTime() : Infinity;
  if (since < 10 * 60_000) return false;
  if (last?.ok === false && since < 60 * 60_000) return false;   // hiba után óránként próbálkozunk újra, nem 10 percenként
  const pending = await q1(`SELECT 1 FROM steam_fin_dates WHERE status = 'pending'`);
  if (pending) return true;
  return !s.lastSuccessAt || now.getTime() - new Date(s.lastSuccessAt).getTime() > 23 * 3600_000;
}

// ---------------------------------------------------------------------------------------------
// Szinkron: változott napok → teljes napi újratöltés (törlés + csere), idempotens
// ---------------------------------------------------------------------------------------------
export async function syncSteamSales(opts: { maxCalls?: number; by?: string | null } = {}) {
  const maxCalls = opts.maxCalls ?? 300;
  const s = await getSteamState();
  const run = (await q1<{ id: string }>(`INSERT INTO steam_fin_runs (kind, hw_before, requested_by) VALUES ('sync', $1, $2) RETURNING id`, [s.highwatermark, opts.by ?? null]))!;
  let calls = 0, datesQueued = 0, datesLoaded = 0, rowsLoaded = 0;
  const finish = async (ok: boolean, error: string | null, hwAfter: string) => {
    await q(`UPDATE steam_fin_runs SET finished_at = now(), ok = $2, error = $3, hw_after = $4, dates_queued = $5, dates_loaded = $6, rows_loaded = $7, calls = $8 WHERE id = $1`,
      [run.id, ok, error, hwAfter, datesQueued, datesLoaded, rowsLoaded, calls]);
  };
  let hw = s.highwatermark;
  try {
    // 1) mely napok változtak
    const ch = await call('GetChangedDatesForPartner', { highwatermark: hw }); calls++;
    const dates = (Array.isArray(ch.dates) ? ch.dates : []).filter((d): d is string => typeof d === 'string');
    const next = big(ch.result_highwatermark) ?? hw;
    await tx(async (c) => {
      for (const d of dates) {
        const nd = normDate(d);
        if (!nd) continue;
        await c.query(`INSERT INTO steam_fin_dates (date, date_text, status, attempts, last_error, queued_at) VALUES ($1, $2, 'pending', 0, NULL, now())
          ON CONFLICT (date) DO UPDATE SET date_text = EXCLUDED.date_text, status = 'pending', attempts = 0, last_error = NULL, queued_at = now()`, [nd, d]);
        datesQueued++;
      }
      // a highwatermark csak akkor lép, ha a napok biztosan sorba kerültek (ugyanabban a tranzakcióban)
      await setState({ highwatermark: next, requestedAt: null }, c);
    });
    hw = next;

    // 2) várakozó napok egyenként; egy nap csak teljes letöltés után cserélődik
    const pending = await q<{ date: string; date_text: string; attempts: number }>(`SELECT date, date_text, attempts FROM steam_fin_dates WHERE status = 'pending' ORDER BY date`);
    for (const p of pending) {
      if (calls >= maxCalls) break;
      try {
        const rows: Row[] = [];
        const names: [string, string, string][] = [];
        let hwId = '0', pages = 0, complete = false;
        while (calls < maxCalls && pages < MAX_PAGES_PER_DATE) {
          const res = await call('GetDetailedSales', { date: p.date_text, highwatermark_id: hwId }); calls++; pages++;
          rows.push(...arr(res.results));
          for (const a of arr(res.app_info)) if (big(a.appid) && str(a.app_name, 300)) names.push(['app', big(a.appid)!, str(a.app_name, 300)!]);
          for (const a of arr(res.package_info)) if (big(a.packageid) && str(a.package_name, 300)) names.push(['package', big(a.packageid)!, str(a.package_name, 300)!]);
          for (const a of arr(res.bundle_info)) if (big(a.bundleid) && str(a.bundle_name, 300)) names.push(['bundle', big(a.bundleid)!, str(a.bundle_name, 300)!]);
          for (const a of arr(res.country_info)) if (str(a.country_code, 8) && str(a.country_name, 128)) names.push(['country', str(a.country_code, 8)!, str(a.country_name, 128)!]);
          const maxId = big(res.max_id);
          if (maxId === null || maxId === hwId) { complete = true; break; }
          hwId = maxId;
          await pause(250);
        }
        // QA 2026-12-19: ha a nap a lapkorlátba ütközött (nem a hívás-keretbe), ne töltse le újra és újra 10 percenként – hibásnak jelöljük (újrapróbálható)
        if (!complete && pages >= MAX_PAGES_PER_DATE) throw new SteamError('TOO_LARGE', `A nap túl nagy (${MAX_PAGES_PER_DATE} lapnál több) – nem töltöttük be.`);
        if (!complete) break;   // a keret elfogyott: a nap marad várakozó, a következő futás folytatja (részleges adatot nem írunk)
        let dup = 0;
        await tx(async (c) => {
          await c.query(`DELETE FROM steam_fin_rows WHERE date = $1`, [p.date]);
          for (const r of rows) {
            const v = toRow(r);
            const ins = await c.query(`INSERT INTO steam_fin_rows (date, ${COLS}) VALUES ($1, ${v.map((_, i) => `$${i + 2}`).join(', ')}) ON CONFLICT (date, row_key) DO NOTHING`, [p.date, ...v]);
            if (!ins.rowCount) dup++;
          }
          for (const [kind, ref, name] of names) await c.query(`INSERT INTO steam_fin_names (kind, ref, name) VALUES ($1, $2, $3) ON CONFLICT (kind, ref) DO UPDATE SET name = EXCLUDED.name`, [kind, ref, name]);
          await c.query(`UPDATE steam_fin_dates SET status = 'done', rows = $2, loaded_at = now(), last_error = $3 WHERE date = $1`,
            [p.date, rows.length - dup, dup ? `${dup} ismétlődő sor kihagyva (azonos azonosító mezők).` : null]);
        });
        datesLoaded++; rowsLoaded += rows.length - dup;
      } catch (e) {
        const msg = e instanceof SteamError ? e.message : clean((e as Error).message);
        // kulcs-, keret- vagy hálózati hiba nem a nap hibája: a próbálkozás nem fogy, a futás megáll
        if (e instanceof SteamError && (e.code === 'FORBIDDEN' || e.code === 'RATE' || e.code === 'NO_KEY' || e.code === 'NETWORK')) {
          await q(`UPDATE steam_fin_dates SET last_error = $2 WHERE date = $1`, [p.date, msg]);
          throw e;
        }
        await q(`UPDATE steam_fin_dates SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= $3 THEN 'failed' ELSE 'pending' END, last_error = $2 WHERE date = $1`, [p.date, msg, MAX_ATTEMPTS]);
      }
    }
    const left = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM steam_fin_dates WHERE status = 'pending'`);
    if (!left?.n) await setState({ lastSuccessAt: new Date().toISOString() });
    await finish(true, left?.n ? `${left.n} nap még várakozik (a következő futás folytatja).` : null, hw);
  } catch (e) {
    const msg = e instanceof SteamError ? e.message : clean((e as Error).message);
    await finish(false, msg, hw);
    return { ok: false, error: msg, calls, datesQueued, datesLoaded, rowsLoaded };
  }
  return { ok: true, calls, datesQueued, datesLoaded, rowsLoaded };
}

/** Kudarcos nap újrapróbálása (Admin). */
export async function retryFailedDates(by: string) {
  const r = await q(`UPDATE steam_fin_dates SET status = 'pending', attempts = 0 WHERE status = 'failed' RETURNING date`);
  await setState({ requestedAt: new Date().toISOString() });
  await audit({ userId: by, action: 'steam_fin_retry', entityType: 'settings', entityId: 'steam_financial', details: { dates: r.length } });
  return r.length;
}

// ---------------------------------------------------------------------------------------------
// Nézet (Admin): állapot, frissesség, havi összesítő alkalmazásonként
// ---------------------------------------------------------------------------------------------
export type SteamMonth = { appid: string | null; app_name: string | null; game_id: string | null; game_name: string | null; month: string; units_sold: number | null; units_returned: number | null;
  net_units: number | null; activations: number | null; gross_usd: string | null; returns_usd: string | null; tax_usd: string | null; net_usd: string | null; days: number };
export async function steamView() {
  const s = await getSteamState();
  const [runs, dates, months] = await Promise.all([
    q<{ kind: string; started_at: Date; finished_at: Date | null; ok: boolean | null; dates_queued: number; dates_loaded: number; rows_loaded: number; calls: number; error: string | null }>(
      `SELECT kind, started_at, finished_at, ok, dates_queued, dates_loaded, rows_loaded, calls, error FROM steam_fin_runs WHERE kind <> 'wishlist' ORDER BY started_at DESC LIMIT 8`),
    q1<{ first: string | null; last: string | null; done: number; pending: number; failed: number; rows: number }>(
      `SELECT min(date) FILTER (WHERE status = 'done')::text AS first, max(date) FILTER (WHERE status = 'done')::text AS last,
        count(*) FILTER (WHERE status = 'done')::int AS done, count(*) FILTER (WHERE status = 'pending')::int AS pending, count(*) FILTER (WHERE status = 'failed')::int AS failed,
        (SELECT count(*)::int FROM steam_fin_rows) AS rows FROM steam_fin_dates`),
    q<SteamMonth>(
      // 2027-01-01: előbb napra, aztán hónapra összesít, és csak a kész sorokhoz keres nevet – sok eladási sornál különben másodpercekig tart
      `WITH d AS (SELECT primary_appid, date, sum(gross_units_sold) AS a, sum(gross_units_returned) AS b, sum(net_units_sold) AS c, sum(gross_units_activated) AS e,
          sum(gross_sales_usd) AS f, sum(gross_returns_usd) AS h, sum(net_tax_usd) AS i, sum(net_sales_usd) AS j FROM steam_fin_rows GROUP BY 1, 2),
        r AS (SELECT primary_appid::text AS appid, to_char(date, 'YYYY-MM') AS month, sum(a)::int AS units_sold, sum(b)::int AS units_returned, sum(c)::int AS net_units, sum(e)::int AS activations,
          sum(f)::text AS gross_usd, sum(h)::text AS returns_usd, sum(i)::text AS tax_usd, sum(j)::text AS net_usd, count(*)::int AS days FROM d GROUP BY 1, 2)
       SELECT r.appid, n.name AS app_name, g.id AS game_id, g.name AS game_name, r.month, r.units_sold, r.units_returned, r.net_units, r.activations, r.gross_usd, r.returns_usd, r.tax_usd, r.net_usd, r.days
       FROM r
       LEFT JOIN steam_fin_names n ON n.kind = 'app' AND n.ref = r.appid
       LEFT JOIN LATERAL (SELECT gg.id, gg.name FROM game_links l JOIN games gg ON gg.id = l.game_id
          WHERE l.kind = 'steam' AND l.external_id = r.appid AND gg.merged_into IS NULL AND gg.deleted_at IS NULL AND gg.origin <> 'versenytars' LIMIT 1) g ON true
       ORDER BY r.month DESC, n.name NULLS LAST LIMIT 600`),
  ]);
  const syncedOk = runs.some((r) => r.kind === 'sync' && r.ok);
  const noData = syncedOk && !!dates && dates.done + dates.pending + dates.failed === 0;
  return { noData, configured: steamConfigured(), highwatermark: s.highwatermark, requestedAt: s.requestedAt, lastSuccessAt: s.lastSuccessAt, runs, dates, months, wishlist: await wishlistView() };
}

/**
 * Meddig teljes a letöltött eladási adat (csendes-óceáni nap): az utolsó sikeres letöltés előtti nap,
 * de legfeljebb az első még nem kész (függő / hibás) nap előttig. null: még nem volt sikeres letöltés.
 */
export async function steamCoverageDay(): Promise<string | null> {
  const r = await q1<{ upto: string | null; gap: string | null; any_done: boolean }>(`SELECT
      (SELECT (max(finished_at) AT TIME ZONE 'America/Los_Angeles')::date - 1 FROM steam_fin_runs WHERE kind = 'sync' AND ok)::text AS upto,
      (SELECT min(date)::text FROM steam_fin_dates WHERE status <> 'done') AS gap,
      EXISTS (SELECT 1 FROM steam_fin_dates WHERE status = 'done') AS any_done`);
  // 2026-12-18: ha a Steam még egyetlen napra sem adott adatot (pl. rossz fajta kulcs), nincs „0 eladás” – nincs adat
  if (!r?.upto || !r.any_done) return null;
  return r.gap && r.gap <= r.upto ? addDays(r.gap, -1) : r.upto;
}

// ---------------------------------------------------------------------------------------------
// Kívánságlista (GetAppWishlistReporting, ugyanaz a Financial kulcs). Forrás: a Steam leírása (ellenőrizve 2026-12-11):
//  - paraméter: appid + date (GMT); a válasz: wishlist_summary, country_summary[], language_summary[], app_min_date;
//  - tartományon kívüli napra csak app_min_date jön; a lezárt napok nem változnak (elég egyszer lekérni);
//  - az appid-ket a saját eladási sorokból (primary_appid) ÉS a stúdió saját játékainak listájából vesszük (migráció 136) –
//    különben eladás nélkül (készülő játék, vagy amíg az eladási letöltés nem ad napot) a kívánságlista sem jönne.
// ---------------------------------------------------------------------------------------------
const dayStr = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return dayStr(d); };
const FATAL = ['FORBIDDEN', 'RATE', 'NO_KEY', 'NETWORK'];
const SOLD_APPS = `SELECT DISTINCT primary_appid AS appid FROM steam_fin_rows WHERE primary_appid > 0`;
const OWN_APPS = `${SOLD_APPS} UNION SELECT (a->>'steam')::bigint FROM app_settings s, jsonb_array_elements(s.value->'apps') a WHERE s.key = 'marketing.studio' AND a->>'steam' IS NOT NULL`;

/** Kell-e kívánságlista-futás: új app, lemaradás (a tegnapi nap még nincs meg), hiba után óránként. */
export async function wishlistDue(now = new Date()): Promise<boolean> {
  if (!steamConfigured()) return false;
  const last = await q1<{ started_at: Date; ok: boolean | null }>(`SELECT started_at, ok FROM steam_fin_runs WHERE kind = 'wishlist' ORDER BY started_at DESC LIMIT 1`);
  const { wlRequestedAt } = await getSteamState();
  if (wlRequestedAt && (!last || new Date(wlRequestedAt) > last.started_at)) return true;   // kézi kérés: egyszer, rögtön
  const since = last ? now.getTime() - last.started_at.getTime() : Infinity;
  if (since < 10 * 60_000) return false;
  if (last?.ok === false && since < 60 * 60_000) return false;
  const yesterday = addDays(dayStr(now), -1);
  const r = await q1(
    `SELECT 1 FROM (${OWN_APPS}) s LEFT JOIN steam_wl_apps a USING (appid)
     WHERE a.appid IS NULL OR ((a.next_date IS NULL OR a.next_date < $1::date) AND (a.last_error IS NULL OR a.updated_at < $2::timestamptz - interval '6 hours')) LIMIT 1`,
    [yesterday, now.toISOString()]);
  return !!r;
}

const wlSum = (x: unknown) => { const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  return { adds: int(o.wishlist_adds), deletes: int(o.wishlist_deletes), purchases: int(o.wishlist_purchases), gifts: int(o.wishlist_gifts) }; };

export async function syncSteamWishlist(opts: { maxCalls?: number; now?: Date } = {}) {
  const maxCalls = opts.maxCalls ?? 200;
  const today = dayStr(opts.now ?? new Date());
  const yesterday = addDays(today, -1);
  const closed = addDays(today, -2);          // ennél régebbi nap lezárt: a mutató túlléphet rajta; a tegnapit másnap újra lekérjük
  const run = (await q1<{ id: string }>(`INSERT INTO steam_fin_runs (kind) VALUES ('wishlist') RETURNING id`))!;
  let calls = 0, days = 0;
  const finish = (ok: boolean, error: string | null) =>
    q(`UPDATE steam_fin_runs SET finished_at = now(), ok = $2, error = $3, dates_loaded = $4, calls = $5 WHERE id = $1`, [run.id, ok, error, days, calls]);
  try {
    await q(`INSERT INTO steam_wl_apps (appid) ${OWN_APPS} ON CONFLICT DO NOTHING`);
    const apps = await q<{ appid: string; next_date: string | null; sold: boolean }>(
      `SELECT appid::text, next_date::text, appid IN (${SOLD_APPS}) AS sold FROM steam_wl_apps WHERE (next_date IS NULL OR next_date <= $1::date)
        AND (last_error IS NULL OR updated_at < now() - interval '6 hours') ORDER BY appid`, [yesterday]);
    let good = 0, refused: SteamError | null = null;
    for (const a of apps) {
      if (calls >= maxCalls) break;
      try {
        let d: string = a.next_date ?? '';
        if (!a.next_date) {
          // első alkalom: a Steam megmondja, mettől van adat (app_min_date)
          const res = await call('GetAppWishlistReporting', { appid: a.appid, date: yesterday }); calls++;
          const min = typeof res.app_min_date === 'string' ? normDate(res.app_min_date) : null;
          if (!min) throw new SteamError('FORMAT', 'A Steam nem adta meg, mettől van kívánságlista-adat (app_min_date).');
          await q(`UPDATE steam_wl_apps SET min_date = $2, next_date = $2, last_error = NULL, updated_at = now() WHERE appid = $1`, [a.appid, min]);
          d = min;
          await pause(500);
        }
        while (d <= yesterday && calls < maxCalls) {
          const res = await call('GetAppWishlistReporting', { appid: a.appid, date: d }); calls++;
          const s = wlSum(res.wishlist_summary);
          const ws = (res.wishlist_summary && typeof res.wishlist_summary === 'object' ? res.wishlist_summary : {}) as Record<string, unknown>;
          const countries = arr(res.country_summary).map((c) => ({ code: str(c.country_code, 8), name: str(c.country_name, 128), region: str(c.region, 64), ...wlSum(c.summary_actions) })).filter((c) => c.code);
          const languages = arr(res.language_summary).map((l) => ({ language: int(l.language), name: str(l.language_name, 64), ...wlSum(l.summary_actions) }));
          await tx(async (c) => {
            await c.query(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts, adds_windows, adds_mac, adds_linux, countries, languages, loaded_at)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
              ON CONFLICT (appid, date) DO UPDATE SET adds = EXCLUDED.adds, deletes = EXCLUDED.deletes, purchases = EXCLUDED.purchases, gifts = EXCLUDED.gifts,
                adds_windows = EXCLUDED.adds_windows, adds_mac = EXCLUDED.adds_mac, adds_linux = EXCLUDED.adds_linux, countries = EXCLUDED.countries, languages = EXCLUDED.languages, loaded_at = now()`,
              [a.appid, d, s.adds, s.deletes, s.purchases, s.gifts, int(ws.wishlist_adds_windows), int(ws.wishlist_adds_mac), int(ws.wishlist_adds_linux), JSON.stringify(countries), JSON.stringify(languages)]);
            await c.query(`UPDATE steam_wl_apps SET next_date = $2, last_error = NULL, updated_at = now() WHERE appid = $1`, [a.appid, d <= closed ? addDays(d, 1) : d]);
          });
          days++;
          d = addDays(d, 1);
          await pause(500);
        }
        good++;
      } catch (e) {
        // a listáról felvett játék lehet másik partnerfiókban: annak az elutasítása csak rá vonatkozik, a többit nem állítja meg
        const onlyThis = e instanceof SteamError && e.code === 'FORBIDDEN' && !a.sold;
        if (onlyThis) refused = e as SteamError;
        else if (e instanceof SteamError && FATAL.includes(e.code)) throw e;
        const msg = e instanceof SteamError ? e.message : clean((e as Error).message);
        await q(`UPDATE steam_wl_apps SET last_error = $2, updated_at = now() WHERE appid = $1`, [a.appid, msg]);
      }
    }
    if (refused && !good) throw refused;          // mindegyiket elutasította → a kulccsal van a baj
    await finish(true, null);
    return { ok: true, calls, days };
  } catch (e) {
    const msg = e instanceof SteamError ? e.message : clean((e as Error).message);
    await finish(false, msg);
    return { ok: false, error: msg, calls, days };
  }
}

export type WishlistMonth = { appid: string; month: string; adds: number | null; deletes: number | null; purchases: number | null; gifts: number | null; days: number };
async function wishlistView() {
  const yesterday = addDays(dayStr(new Date()), -1);
  const [status, months, errors, lastRun] = await Promise.all([
    q1<{ apps: number; first: string | null; last: string | null; days: number; backlog: number }>(
      `SELECT (SELECT count(*)::int FROM steam_wl_apps) AS apps, min(date)::text AS first, max(date)::text AS last, count(*)::int AS days,
        (SELECT coalesce(sum(greatest(0, $1::date - next_date)), 0)::int FROM steam_wl_apps WHERE next_date IS NOT NULL) AS backlog FROM steam_wl_days`, [yesterday]),
    q<WishlistMonth>(
      `SELECT appid::text, to_char(date, 'YYYY-MM') AS month, sum(adds)::int AS adds, sum(deletes)::int AS deletes, sum(purchases)::int AS purchases, sum(gifts)::int AS gifts, count(*)::int AS days
       FROM steam_wl_days GROUP BY 1, 2 ORDER BY 2 DESC LIMIT 600`),
    q<{ appid: string; last_error: string }>(`SELECT appid::text, last_error FROM steam_wl_apps WHERE last_error IS NOT NULL ORDER BY appid LIMIT 20`),
    q1<{ started_at: Date; ok: boolean | null; error: string | null }>(`SELECT started_at, ok, error FROM steam_fin_runs WHERE kind = 'wishlist' ORDER BY started_at DESC LIMIT 1`),
  ]);
  return { status, months, errors, lastRun };
}
