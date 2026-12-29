import { q } from './db';
import { changePct, commonLastDay, dayAdd, prevMonth, sumIn, windows, type Window } from './own-finance-util';
import { META_NAME, metaCoverage, missingDays } from './meta-sales';
import { steamCoverageDay } from './steam-financial';

/**
 * Ma oldal – „💰 Saját eladások” blokk (V1.8 15.; Dani 2026-12-18: esti csomag 2. része). BIZALMAS: csak admin hívhatja / látja.
 * Források (csak az adatbázis, semmit nem kér le, AI-t nem hív):
 *  - Steam pénzügyi letöltés (steam_fin_rows): az utolsó teljes adatnapig (steamCoverageDay) 7 és 30 nap, az előző 7 / 30 naphoz mérve;
 *    a darabszám a mikrotranzakció nélkül (ugyanúgy, mint a kalibrációnál), a nettó USD mindennel együtt;
 *  - Steam kívánságlista (steam_wl_days): az alkalmazások közös utolsó napjáig, ugyanígy;
 *  - havi CSV-import (sales_monthly, aktív sorok): platformonként és pénznemenként a legutóbbi hónap és az előző hónap
 *    (ha az előző hónap nincs betöltve: „nincs adat”, nem 0).
 *  - Meta napi jelentés (meta_fin_rows, migráció 144): az utolsó betöltött napig 7 és 30 nap; a hiányzó napot kiírjuk, ilyenkor % nincs.
 *    Nettó = adó nélkül, a bolt jutaléka ELŐTT (így vethető össze a Steam nettójával); külön: ebből a jutalék után nekünk mennyi.
 * A Steam csak azokat a napokat adja vissza, amelyeken változás volt – a hiányzó nap 0 eladás.
 */

export type Money = { units: number; usd: number; microUsd: number };
export type Cmp<T> = { len: number; cur: Window & T; prev: Window & T; unitsPct: number | null; usdPct?: number | null };
export type WlSum = { adds: number; deletes: number; purchases: number };
export type GameRow = { appid: string; name: string; gameId: string | null; units: number; usd: number; prevUsd: number; usdPct: number | null };
export type CsvRow = { platform: string; currency: string | null; month: string; units: number | null; net: number | null;
  prev: { month: string; units: number | null; net: number | null } | null; unitsPct: number | null; netPct: number | null };
export type PlatformMonth = { units: number | null; net: number | null; currency: string | null; source: 'api' | 'csv'; dev?: number; to?: string | null; missing?: number };
export type MetaMoney = { units: number; usd: number; dev: number; missing: number };
export type MetaGame = { appId: string; name: string | null; gameId: string | null; units: number; usd: number; dev: number };
/** Havi összesítő (Dani 2026-12-18: „Meta és Steam is külön és egyben is”). Közös összeg csak azonos pénznemnél – átváltás (becslés) nincs. */
export type MonthRow = { month: string; partialTo: string | null; steam: PlatformMonth | null; meta: PlatformMonth[];
  total: { units: number | null; net: number; currency: string } | null; totalNote: string | null };
export type OwnFinance = {
  monthly: MonthRow[];
  steam: { coverage: string; periods: Cmp<Money>[]; games: GameRow[] } | null;
  wishlist: { last: string; periods: Cmp<WlSum>[]; lagging: { appid: string; name: string; last: string }[] } | null;
  csv: CsvRow[];
  meta?: { coverage: string; periods: Cmp<MetaMoney>[]; games: MetaGame[] } | null;
};

const n = (x: unknown) => (x === null || x === undefined ? 0 : Number(x));
const nn = (x: unknown) => (x === null || x === undefined ? null : Number(x));
const round2 = (x: number) => Math.round(x * 100) / 100;

export async function ownFinance(): Promise<OwnFinance> {
  const [coverage, wlLast, csvRows] = await Promise.all([
    steamCoverageDay(),
    q<{ appid: string; last: string; name: string | null }>(`SELECT d.appid::text, max(d.date)::text AS last, max(nm.name) AS name FROM steam_wl_days d
      LEFT JOIN steam_fin_names nm ON nm.kind = 'app' AND nm.ref = d.appid::text GROUP BY d.appid`),
    q<{ platform: string; currency: string | null; month: string; units: number | null; net: string | null }>(
      `SELECT platform, currency, month::text, sum(units)::int AS units, sum(net)::text AS net FROM sales_monthly WHERE superseded_at IS NULL
        GROUP BY platform, currency, month ORDER BY platform, currency NULLS FIRST, month DESC`),
  ]);

  let steam: OwnFinance['steam'] = null;
  if (coverage) {
    const from = windows(coverage, 30).prev.from;
    const [daily, games] = await Promise.all([
      q<{ day: string; units: number; usd: string; micro: string }>(
        `SELECT date::text AS day, coalesce(sum(net_units_sold) FILTER (WHERE coalesce(line_item_type, '') !~* 'micro'), 0)::int AS units,
           coalesce(sum(net_sales_usd), 0)::text AS usd, coalesce(sum(net_sales_usd) FILTER (WHERE coalesce(line_item_type, '') ~* 'micro'), 0)::text AS micro
          FROM steam_fin_rows WHERE date BETWEEN $1::date AND $2::date GROUP BY date`, [from, coverage]),
      q<{ appid: string; name: string | null; game_id: string | null; units: number; usd: string; prev_usd: string }>(
        `SELECT r.primary_appid::text AS appid, coalesce(g.name, nm.name) AS name, g.id AS game_id,
           coalesce(sum(r.net_units_sold) FILTER (WHERE r.date > $2::date - 30 AND coalesce(r.line_item_type, '') !~* 'micro'), 0)::int AS units,
           coalesce(sum(r.net_sales_usd) FILTER (WHERE r.date > $2::date - 30), 0)::text AS usd,
           coalesce(sum(r.net_sales_usd) FILTER (WHERE r.date <= $2::date - 30), 0)::text AS prev_usd
          FROM steam_fin_rows r
          LEFT JOIN steam_fin_names nm ON nm.kind = 'app' AND nm.ref = r.primary_appid::text
          LEFT JOIN LATERAL (SELECT gg.id, gg.name FROM game_links l JOIN games gg ON gg.id = l.game_id
             WHERE l.kind = 'steam' AND l.external_id = r.primary_appid::text AND gg.merged_into IS NULL AND gg.deleted_at IS NULL AND gg.origin <> 'versenytars' LIMIT 1) g ON true
         WHERE r.date BETWEEN $1::date AND $2::date AND r.primary_appid IS NOT NULL
         GROUP BY 1, 2, 3`, [from, coverage]),
    ]);
    const rows = daily.map((d) => ({ day: d.day, units: n(d.units), usd: n(d.usd), micro: n(d.micro) }));
    const money = (w: Window): Window & Money => ({ ...w, units: sumIn(rows, w, (r) => r.units), usd: round2(sumIn(rows, w, (r) => r.usd)), microUsd: round2(sumIn(rows, w, (r) => r.micro)) });
    const periods = [7, 30].map((len) => {
      const w = windows(coverage, len);
      const cur = money(w.cur), prev = money(w.prev);
      return { len, cur, prev, unitsPct: changePct(cur.units, prev.units), usdPct: changePct(cur.usd, prev.usd) };
    });
    const gameRows: GameRow[] = games
      .map((g) => ({ appid: g.appid, name: g.name ?? `Steam ${g.appid}`, gameId: g.game_id, units: n(g.units), usd: round2(n(g.usd)), prevUsd: round2(n(g.prev_usd)), usdPct: changePct(n(g.usd), n(g.prev_usd)) }))
      .filter((g) => g.usd !== 0 || g.prevUsd !== 0 || g.units !== 0)
      .sort((a, b) => b.usd - a.usd || b.prevUsd - a.prevUsd || a.name.localeCompare(b.name))
      .slice(0, 5);
    steam = { coverage, periods, games: gameRows };
  }

  let wishlist: OwnFinance['wishlist'] = null;
  const { last, used, lagging } = commonLastDay(wlLast);
  if (last) {
    const daily = await q<{ day: string; adds: number; deletes: number; purchases: number }>(
      `SELECT date::text AS day, coalesce(sum(adds), 0)::int AS adds, coalesce(sum(deletes), 0)::int AS deletes, coalesce(sum(purchases), 0)::int AS purchases
         FROM steam_wl_days WHERE date BETWEEN $1::date AND $2::date AND appid = ANY($3::bigint[]) GROUP BY date`, [windows(last, 30).prev.from, last, used.map((a) => a.appid)]);
    const sum = (w: Window): Window & WlSum => ({ ...w, adds: sumIn(daily, w, (r) => n(r.adds)), deletes: sumIn(daily, w, (r) => n(r.deletes)), purchases: sumIn(daily, w, (r) => n(r.purchases)) });
    wishlist = { last, periods: [7, 30].map((len) => {
      const w = windows(last, len);
      const cur = sum(w.cur), prev = sum(w.prev);
      return { len, cur, prev, unitsPct: changePct(cur.adds, prev.adds) };
    }), lagging: lagging.map((a) => ({ appid: a.appid, name: a.name ?? `Steam ${a.appid}`, last: a.last })) };
  }

  // Meta napi jelentés
  const mcov = await metaCoverage();
  let meta: OwnFinance['meta'] = null;
  if (mcov) {
    const from = windows(mcov.last, 30).prev.from;
    const [daily, games] = await Promise.all([
      q<{ day: string; units: number; usd: string; dev: string }>(`SELECT day::text, sum(units)::int AS units, sum(net_usd)::text AS usd, sum(dev_usd)::text AS dev FROM meta_fin_rows WHERE day BETWEEN $1::date AND $2::date GROUP BY day`, [from, mcov.last]),
      q<{ app_id: string; name: string | null; game_id: string | null; units: number; usd: string; dev: string }>(
        `SELECT r.app_id, coalesce(mn.name, g.name, st.name) AS name, g.id AS game_id, sum(r.units)::int AS units, sum(r.net_usd)::text AS usd, sum(r.dev_usd)::text AS dev
           FROM meta_fin_rows r ${META_NAME} WHERE r.day > $1::date - 30 AND r.day <= $1::date GROUP BY 1, 2, 3 ORDER BY sum(r.net_usd) DESC, 1 LIMIT 12`, [mcov.last]),
    ]);
    const rows = daily.map((d) => ({ day: d.day, units: n(d.units), usd: n(d.usd), dev: n(d.dev) }));
    const money = (w: Window): Window & MetaMoney => ({ ...w, units: sumIn(rows, w, (x) => x.units), usd: round2(sumIn(rows, w, (x) => x.usd)), dev: round2(sumIn(rows, w, (x) => x.dev)), missing: missingDays(mcov.days, w.from, w.to).length });
    meta = { coverage: mcov.last, periods: [7, 30].map((len) => {
      const w = windows(mcov.last, len), cur = money(w.cur), prev = money(w.prev), ok = !cur.missing && !prev.missing;
      return { len, cur, prev, unitsPct: ok ? changePct(cur.units, prev.units) : null, usdPct: ok ? changePct(cur.usd, prev.usd) : null };
    }), games: games.map((g) => ({ appId: g.app_id, name: g.name, gameId: g.game_id, units: n(g.units), usd: round2(n(g.usd)), dev: round2(n(g.dev)) })) };
  }

  // havi CSV: platformonként + pénznemenként a legutóbbi hónap és (ha betöltötték) az előző hónap
  const csv: CsvRow[] = [];
  const seen = new Set<string>();
  for (const r of csvRows) {
    const key = `${r.platform}|${r.currency ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pm = prevMonth(r.month);
    const p = csvRows.find((x) => x.platform === r.platform && (x.currency ?? '') === (r.currency ?? '') && x.month === pm) ?? null;
    const units = r.units, net = nn(r.net);
    csv.push({ platform: r.platform, currency: r.currency, month: r.month, units, net,
      prev: p ? { month: p.month, units: p.units, net: nn(p.net) } : null,
      unitsPct: p && units !== null && p.units !== null ? changePct(units, p.units) : null,
      netPct: p && net !== null && nn(p.net) !== null ? changePct(net, nn(p.net)!) : null });
  }
  // havi összesítő: Steam (automatikus letöltés; ha abban a hónapban nincs, a feltöltött Steam-CSV) + Meta (napi jelentés; ha nincs vagy hiányos, a feltöltött havi fájl) + együtt
  const metaApi = mcov ? await q<{ month: string; units: number; usd: string; dev: string }>(
    `SELECT to_char(d.day, 'YYYY-MM') AS month, coalesce(sum(r.units), 0)::int AS units, coalesce(sum(r.net_usd), 0)::text AS usd, coalesce(sum(r.dev_usd), 0)::text AS dev
       FROM meta_fin_days d LEFT JOIN meta_fin_rows r USING (company_id, day) WHERE d.day <= $1::date GROUP BY 1`, [mcov.last]) : [];
  const steamApi = coverage ? await q<{ month: string; units: number; usd: string }>(
    `SELECT to_char(date, 'YYYY-MM') AS month, coalesce(sum(net_units_sold) FILTER (WHERE coalesce(line_item_type, '') !~* 'micro'), 0)::int AS units,
       coalesce(sum(net_sales_usd), 0)::text AS usd FROM steam_fin_rows WHERE date <= $1::date GROUP BY 1`, [coverage]) : [];
  const ym = (m: string) => m.slice(0, 7);
  const months = [...new Set([...steamApi.map((r) => r.month), ...metaApi.map((r) => r.month), ...csvRows.map((r) => ym(r.month))])].sort().reverse().slice(0, 3);
  const monthly: MonthRow[] = months.map((m) => {
    const api = steamApi.find((r) => r.month === m);
    const steamCsv = csvRows.filter((r) => r.platform === 'steam' && ym(r.month) === m);
    const steamM: PlatformMonth | null = api ? { units: n(api.units), net: round2(n(api.usd)), currency: 'USD', source: 'api' }
      : steamCsv.length === 1 ? { units: steamCsv[0].units, net: nn(steamCsv[0].net), currency: steamCsv[0].currency, source: 'csv' } : null;
    const metaCsv: PlatformMonth[] = csvRows.filter((r) => r.platform === 'meta' && ym(r.month) === m).map((r) => ({ units: r.units, net: nn(r.net), currency: r.currency, source: 'csv' }));
    const ma = metaApi.find((r) => r.month === m);
    const monthEnd = dayAdd(`${dayAdd(`${m}-28`, 4).slice(0, 7)}-01`, -1);
    const upTo = mcov && mcov.last < monthEnd ? mcov.last : monthEnd;
    const gap = ma ? missingDays(mcov!.days, `${m}-01`, upTo).length : 0;
    const metaRows: PlatformMonth[] = ma && !(gap && metaCsv.length)
      ? [{ units: n(ma.units), net: round2(n(ma.usd)), dev: round2(n(ma.dev)), currency: 'USD', source: 'api', to: upTo < monthEnd ? upTo : null, missing: gap }] : metaCsv;
    const parts = [...(steamM ? [steamM] : []), ...metaRows];
    const curs = new Set(parts.map((x) => (x.currency ?? '').toUpperCase()));
    let total: MonthRow['total'] = null, totalNote: string | null = null;
    if (steamCsv.length > 1 && !api) totalNote = 'A Steam-CSV-ben ebben a hónapban több pénznem van – nem összegzem.';
    else if (parts.length < 2) totalNote = null;
    else if (curs.size !== 1 || curs.has('')) totalNote = 'Eltérő vagy hiányzó pénznem – közös összeget nem számolok (átváltás becslés volna).';
    else if (gap && metaRows[0]?.source === 'api') totalNote = `A Meta-adatból ${gap} nap hiányzik ebben a hónapban – közös összeget nem számolok.`;
    else if (parts.some((x) => x.net === null)) totalNote = 'Valamelyik platformnál hiányzik a nettó összeg.';
    else total = { units: parts.every((x) => x.units !== null) ? parts.reduce((a, x) => a + x.units!, 0) : null, net: round2(parts.reduce((a, x) => a + x.net!, 0)), currency: [...curs][0] };
    const partialTo = api && coverage && ym(coverage) === m && dayAdd(coverage, 1).slice(0, 7) === m ? coverage : null;
    return { month: m, partialTo, steam: steamM, meta: metaRows, total, totalNote };
  });
  return { steam, wishlist, csv, monthly, ...(meta ? { meta } : {}) };
}
