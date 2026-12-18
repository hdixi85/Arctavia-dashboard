import { q } from './db';
import { addDays, steamCoverageDay } from './steam-financial';

/**
 * Megjelenés utáni 12 havi eladási görbe a SAJÁT játékainkból (V1.8 10., Dani 2026-12-18: 1A) – BIZALMAS, csak admin kapja.
 * Csak az a játék számít, amelynek mind a 12 hónapja lezárt és lefedett adat (nem találgatunk, nem pótolunk);
 * forrás játékonként: a Steam pénzügyi letöltés napi sorai, ha vannak, különben a havi CSV / Excel-import (sales_monthly).
 * A görbe: a játékonkénti havi arányok (a hónap nettó darabszáma / a 12 hónap összege) átlaga.
 */
export type LaunchCurve = { shares: number[]; games: { name: string; source: 'steam' | 'import' }[] };

export const addMonths = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
};

/** Tiszta: játékonként 12 havi darabszám → átlagos arány. A negatív hónap (visszatérítés) 0, a 0 összegű játék kimarad. */
export function curveFromSeries(series: number[][]): number[] | null {
  const per = series.filter((s) => s.length === 12).map((s) => s.map((x) => Math.max(0, x))).filter((s) => s.reduce((a, b) => a + b, 0) > 0)
    .map((s) => { const t = s.reduce((a, b) => a + b, 0); return s.map((x) => x / t); });
  if (!per.length) return null;
  return Array.from({ length: 12 }, (_, i) => per.reduce((a, s) => a + s[i], 0) / per.length);
}

export async function ownLaunchCurve(): Promise<LaunchCurve | null> {
  const coverage = await steamCoverageDay();
  const series: number[][] = [];
  const games: LaunchCurve['games'] = [];
  // 1) Steam pénzügyi letöltés: megjelenés = a bolti megjelenés napja, ha ismert, különben az első eladási nap
  if (coverage) {
    const apps = await q<{ appid: string; name: string | null; rel: string }>(`SELECT r.primary_appid::text AS appid,
        (SELECT g.name FROM game_links l JOIN games g ON g.id = l.game_id WHERE l.kind = 'steam' AND l.external_id = r.primary_appid::text AND g.merged_into IS NULL LIMIT 1) AS name,
        coalesce((SELECT min(g.release_on) FROM game_links l JOIN games g ON g.id = l.game_id WHERE l.kind = 'steam' AND l.external_id = r.primary_appid::text AND g.merged_into IS NULL),
                 min(r.date) FILTER (WHERE coalesce(r.gross_units_sold, 0) > 0))::text AS rel
      FROM steam_fin_rows r WHERE r.primary_appid > 0 AND coalesce(r.line_item_type, '') !~* 'micro' GROUP BY r.primary_appid`);
    for (const a of apps) {
      if (!a.rel || addDays(addMonths(a.rel, 12), -1) > coverage) continue; // a 12. hónap még nem zárult le / nincs lefedve
      const rows = await q<{ k: number; units: number }>(`SELECT k, coalesce(sum(r.net_units_sold), 0)::int AS units
          FROM generate_series(1, 12) k LEFT JOIN steam_fin_rows r ON r.primary_appid = $1::bigint AND coalesce(r.line_item_type, '') !~* 'micro'
           AND r.date >= ($2::date + make_interval(months => k - 1)) AND r.date < ($2::date + make_interval(months => k))
          GROUP BY k ORDER BY k`, [a.appid, a.rel]);
      const ser = rows.map((r) => Number(r.units));
      if (ser.reduce((x, y) => x + Math.max(0, y), 0) <= 0) continue;
      series.push(ser);
      games.push({ name: a.name ?? `Steam ${a.appid}`, source: 'steam' });
    }
  }
  // 2) Havi import (Steam vagy Meta) azoknál a játékoknál, amelyeknek nincs Steam-letöltése: az első eladott hónaptól 12 egymást követő lezárt hónap
  const imp = await q<{ game_id: string; name: string; platform: string; months: { month: string; units: number | null }[] }>(`SELECT s.game_id, g.name, s.platform,
      json_agg(json_build_object('month', s.month::text, 'units', s.units) ORDER BY s.month) AS months
    FROM sales_monthly s JOIN games g ON g.id = s.game_id
    WHERE s.superseded_at IS NULL AND g.merged_into IS NULL
      AND NOT EXISTS (SELECT 1 FROM game_links l JOIN steam_fin_rows r ON r.primary_appid::text = l.external_id WHERE l.game_id = s.game_id AND l.kind = 'steam')
    GROUP BY s.game_id, g.name, s.platform`);
  const thisMonth = new Date().toISOString().slice(0, 7) + '-01';
  for (const g of imp) {
    const first = g.months.find((m) => (m.units ?? 0) > 0);
    if (!first) continue;
    const want = Array.from({ length: 12 }, (_, i) => addMonths(first.month, i));
    if (want[11] >= thisMonth) continue; // a 12. hónap még nem zárult le
    const byMonth = new Map(g.months.map((m) => [m.month, m.units]));
    if (want.some((m) => byMonth.get(m) === undefined || byMonth.get(m) === null)) continue; // hiányzó hónap → nem pótoljuk
    const ser = want.map((m) => Number(byMonth.get(m)));
    if (ser.reduce((x, y) => x + Math.max(0, y), 0) <= 0) continue;
    series.push(ser);
    games.push({ name: `${g.name} (${g.platform === 'meta' ? 'Meta' : 'Steam'})`, source: 'import' });
  }
  const shares = curveFromSeries(series);
  return shares ? { shares, games } : null;
}
