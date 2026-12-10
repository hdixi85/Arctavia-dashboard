/**
 * Versenytárs-összevetés – tiszta számítások (adatbázis nélkül, a felület is használhatja).
 * Szabályok (leírás 7. és 7.1): a Steam pozitív % és a Meta csillag külön skála, nem vonjuk össze; az értékelésszám
 * nem eladás; a pillanatkép-különbség nem feltétlenül az új értékelések száma (törlés, szűrésváltozás); hiányzó adat null.
 */

/** Medián és kvartilisek (lineáris interpoláció, a táblázatkezelők QUARTILE.INC szerint). Üres mintára null. */
export function quantile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

export type Stats = { n: number; median: number | null; q1: number | null; q3: number | null };
/** Kvartilist csak legalább 4 elemű mintára adunk (kisebb mintánál félrevezető). */
export function stats(values: (number | null | undefined)[]): Stats {
  const v = values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  return { n: v.length, median: quantile(v, 0.5), q1: v.length >= 4 ? quantile(v, 0.25) : null, q3: v.length >= 4 ? quantile(v, 0.75) : null };
}

/** Hányadik percentilis az érték a mintában (a nála kisebbek + a vele egyenlők fele). Legalább 5 elemű mintára. */
export function percentileOf(value: number | null, sample: (number | null | undefined)[]): number | null {
  const v = sample.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  if (value === null || v.length < 5) return null;
  const below = v.filter((x) => x < value).length, eq = v.filter((x) => x === value).length;
  return Math.round(((below + eq / 2) / v.length) * 100);
}

export type Snap = { day: string; total: number | null };
/**
 * Változás az idősorban: a legutóbbi pillanatkép és a legalább `days` nappal korábbi legutolsó pillanatkép különbsége.
 * Ha nincs elég régi pillanatkép, null (nem rekonstruálunk nem gyűjtött napot).
 */
export function deltaOver(snaps: Snap[], days: number): { delta: number; from: string; to: string } | null {
  const s = snaps.filter((x) => x.total !== null).sort((a, b) => a.day.localeCompare(b.day));
  if (s.length < 2) return null;
  const last = s[s.length - 1];
  const limit = new Date(Date.parse(last.day + 'T00:00:00Z') - days * 86_400_000).toISOString().slice(0, 10);
  const base = [...s].reverse().find((x) => x.day <= limit);
  if (!base) return null;
  return { delta: (last.total as number) - (base.total as number), from: base.day, to: last.day };
}

/** Pozitív % a darabszámokból: positive / (positive + negative) * 100, egy tizedesre. */
export function positivePct(positive: number | null, negative: number | null): number | null {
  if (positive === null || negative === null || positive + negative === 0) return null;
  return Math.round((positive / (positive + negative)) * 1000) / 10;
}

/** A pillanatkép elavult, ha az utolsó próbálkozás nem sikerült (van hibaüzenet), vagy a legutolsó sikeres lekérés 48 óránál régebbi. */
export function isStale(check: { last_ok_at: string | Date | null; last_error: string | null } | null, now = Date.now()): boolean {
  if (!check?.last_ok_at) return true;
  if (check.last_error) return true;
  return now - new Date(check.last_ok_at).getTime() > 48 * 3_600_000;
}

export type CountSnap = { day: string; total: number | null; positive: number | null; negative: number | null };
const dayMs = 86_400_000;
const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * dayMs).toISOString().slice(0, 10);

/**
 * Időablakos pozitív %: a legutóbbi és a legalább `days` nappal korábbi pillanatkép pozitív/negatív KÜLÖNBSÉGÉBŐL.
 * Ez közelítés (törölt vagy átminősített értékelés torzít); ha valamelyik különbség negatív vagy nincs új értékelés: null.
 */
export function windowPct(snaps: CountSnap[], days: number): { pct: number; n: number; from: string; to: string } | null {
  const s = snaps.filter((x) => x.positive !== null && x.negative !== null).sort((a, b) => a.day.localeCompare(b.day));
  if (s.length < 2) return null;
  const last = s[s.length - 1];
  const base = [...s].reverse().find((x) => x.day <= addDays(last.day, -days));
  if (!base) return null;
  const dp = last.positive! - base.positive!, dn = last.negative! - base.negative!;
  if (dp < 0 || dn < 0 || dp + dn === 0) return null;
  return { pct: positivePct(dp, dn)!, n: dp + dn, from: base.day, to: last.day };
}

/** A megjelenés óta +7/+30/+90/+365. napon: csak valódi pillanatkép a tűréshatáron belül (nem interpolálunk). */
export const RELEASE_OFFSETS = [7, 30, 90, 365] as const;
const TOLERANCE: Record<number, number> = { 7: 1, 30: 3, 90: 7, 365: 14 };
export function releaseAge(snaps: CountSnap[], releaseOn: string | null): { offset: number; day: string | null; total: number | null; pct: number | null }[] {
  return RELEASE_OFFSETS.map((offset) => {
    if (!releaseOn) return { offset, day: null, total: null, pct: null };
    const target = Date.parse(addDays(releaseOn, offset) + 'T00:00:00Z');
    let best: CountSnap | null = null, bestDist = Infinity;
    for (const x of snaps) {
      if (x.total === null) continue;
      const dist = Math.abs(Date.parse(x.day + 'T00:00:00Z') - target) / dayMs;
      if (dist <= TOLERANCE[offset] && dist < bestDist) { best = x; bestDist = dist; }
    }
    return best ? { offset, day: best.day, total: best.total, pct: positivePct(best.positive, best.negative) } : { offset, day: null, total: null, pct: null };
  });
}

export type AlertThresholds = { enabled: boolean; pctPoints: number; minReviews: number; jumpFactor: number };
export const DEFAULT_THRESHOLDS: AlertThresholds = { enabled: true, pctPoints: 10, minReviews: 30, jumpFactor: 3 };
export type AlertCandidate = { kind: 'ertekeles_romlas' | 'ertekeles_javulas' | 'ertekeles_ugras'; day: string; details: Record<string, number | string> };

/**
 * Jelzés-szabályok (állítható küszöbökkel, a mintaméret alsó határával):
 *  - romlás / javulás: az utolsó 30 nap pozitív %-a (pillanatkép-különbségből) legalább `pctPoints` ponttal eltér az összesítettől,
 *    és legalább `minReviews` új értékelés van az ablakban;
 *  - ugrás: az utolsó 7 nap új értékelése legalább `jumpFactor`-szorosa az előző 4 hét heti átlagának, és legalább `minReviews`.
 */
export function detectAlerts(snaps: CountSnap[], t: AlertThresholds): AlertCandidate[] {
  if (!t.enabled) return [];
  const s = [...snaps].sort((a, b) => a.day.localeCompare(b.day));
  const last = s[s.length - 1];
  if (!last) return [];
  const out: AlertCandidate[] = [];
  const w = windowPct(s, 30);
  const all = positivePct(last.positive, last.negative);
  if (w && all !== null && w.n >= t.minReviews && Math.abs(w.pct - all) >= t.pctPoints) {
    out.push({ kind: w.pct < all ? 'ertekeles_romlas' : 'ertekeles_javulas', day: last.day, details: { recentPct: w.pct, allPct: all, n: w.n, from: w.from, to: w.to } });
  }
  const d7 = deltaOver(s, 7), d35 = deltaOver(s, 35);
  const span = (a: string, b: string) => (Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / dayMs;
  // az utolsó ablak legfeljebb 10 nap, az előző legalább 4 hét legyen (ritka pillanatképnél nem jelzünk)
  if (d7 && d35 && span(d7.from, d7.to) <= 10 && span(d35.from, d7.from) >= 28 && d7.delta >= t.minReviews) {
    const lastWeekly = d7.delta / (span(d7.from, d7.to) / 7);
    const weekly = (d35.delta - d7.delta) / (span(d35.from, d7.from) / 7);
    if (weekly >= 0 && lastWeekly >= t.jumpFactor * Math.max(weekly, 1)) {
      out.push({ kind: 'ertekeles_ugras', day: last.day, details: { lastWeek: Math.round(lastWeekly), weeklyBefore: Math.round(weekly * 10) / 10, from: d7.from, to: d7.to } });
    }
  }
  return out;
}
