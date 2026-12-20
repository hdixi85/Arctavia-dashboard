/**
 * Megjelenés utáni mérés (V1.8 7. és 15.) – tiszta számítások, adatbázis nélkül (a felület is használhatja).
 * Szabályok: csak valódi adat (pillanatkép a tűréshatáron belül, vagy a ma is látható értékelések létrehozási ideje), nem interpolálunk;
 * hiányzó adat null; az értékelésszám nem eladás; Steam és Meta külön skála.
 */
import { RELEASE_OFFSETS } from './games/competitor-util';

export { RELEASE_OFFSETS };
export type Offset = (typeof RELEASE_OFFSETS)[number];
/** a pillanatkép elfogadható eltérése a céltól (nap) – ugyanaz, mint a versenytársaknál */
export const TOLERANCE: Record<Offset, number> = { 7: 1, 30: 3, 90: 7, 365: 14 };
const dayMs = 86_400_000;

export const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * dayMs).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / dayMs);

/** Melyik mérési pont ablakában vagyunk ma (ilyenkor kell friss bolti pillanatkép). */
export function openWindows(releaseOn: string, today: string): Offset[] {
  return RELEASE_OFFSETS.filter((o) => Math.abs(dayDiff(today, addDays(releaseOn, o))) <= TOLERANCE[o]);
}

/** Elérte-e már a játék az adott mérési pontot (a cél napja lezárult). */
export const reached = (releaseOn: string, offset: number, today: string) => addDays(releaseOn, offset) < today;

export type ReviewTime = { createdSec: number; up: boolean };
export type CountedPoint = { offset: Offset; day: string; total: number; positive: number; negative: number };
/**
 * Visszaszámolás a Steam értékelés-listájából: a megjelenés + N. nap végéig (UTC) létrehozott, ma is látható értékelések.
 * Csak a már lezárult napokra (a még el nem ért pont kimarad). A törölt / elrejtett értékelés nem számít – ezt a felület kiírja.
 */
export function countAtOffsets(reviews: ReviewTime[], releaseOn: string, today: string): CountedPoint[] {
  const out: CountedPoint[] = [];
  for (const offset of RELEASE_OFFSETS) {
    if (!reached(releaseOn, offset, today)) continue;
    const day = addDays(releaseOn, offset);
    const end = Date.parse(addDays(day, 1) + 'T00:00:00Z') / 1000;
    let positive = 0, negative = 0;
    for (const r of reviews) if (r.createdSec < end) { if (r.up) positive++; else negative++; }
    out.push({ offset, day, total: positive + negative, positive, negative });
  }
  return out;
}

export const pctOf = (pos: number | null, neg: number | null) =>
  pos === null || neg === null || pos + neg === 0 ? null : Math.round((pos / (pos + neg)) * 1000) / 10;

export type Range3 = { pesszimista: number; alap: number; optimista: number };
export type Verdict = 'alatta' | 'savon_belul' | 'felette';
/** A megjelenés előtti becslés (pesszimista–optimista sáv) és a tény viszonya. */
export function verdictOf(est: Range3, actual: number): Verdict {
  const lo = Math.min(est.pesszimista, est.optimista), hi = Math.max(est.pesszimista, est.optimista);
  return actual < lo ? 'alatta' : actual > hi ? 'felette' : 'savon_belul';
}
export const VERDICT_LABEL: Record<Verdict, string> = { alatta: 'a becsült sáv alatt', savon_belul: 'a becsült sávon belül', felette: 'a becsült sáv felett' };

/** Eladás / értékelés arány egy mérési ponton – csak elég értékelésnél (különben zajos). */
export function unitsPerReview(units: number | null, reviews: number | null, minReviews: number): number | null {
  if (units === null || reviews === null || reviews < minReviews || units <= 0) return null;
  return Math.round((units / reviews) * 10) / 10;
}

/** Medián, csak ha legalább `minN` elem van (kis mintánál nem mondunk számot). */
export function medianIf(values: (number | null)[], minN: number): { n: number; median: number | null } {
  const v = values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length < minN) return { n: v.length, median: null };
  const m = v.length >> 1;
  return { n: v.length, median: v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2 };
}

/** A célnaphoz legközelebbi pillanatkép a tűréshatáron belül (nincs interpoláció). */
export function nearestSnap<T extends { day: string }>(rows: T[], target: string, tol: number, has: (r: T) => boolean): T | null {
  let best: T | null = null, bestDist = Infinity;
  for (const r of rows) {
    if (!has(r)) continue;
    const d = Math.abs(dayDiff(r.day, target));
    if (d <= tol && d < bestDist) { best = r; bestDist = d; }
  }
  return best;
}

/** Halmozott összeg a nap végéig (a napi sorok dátum szerint). */
export function cumulativeAt(rows: { day: string; units: number; netUsd: number }[], day: string): { units: number; netUsd: number } {
  let units = 0, netUsd = 0;
  for (const r of rows) if (r.day <= day) { units += r.units; netUsd += r.netUsd; }
  return { units, netUsd: Math.round(netUsd * 100) / 100 };
}

/** Kvantilis lineáris interpolációval (rendezett másolaton). Üres → null. */
export function quantile(xs: number[], p: number): number | null {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
