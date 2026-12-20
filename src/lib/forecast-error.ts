import { quantile, verdictOf, type Range3, type Verdict } from './release-util';

/**
 * Előrejelzési hibamérés (V1.8 15.: „Előrejelzések és tényleges eredmények összevetése release +30/+90/+365 napnál. Hibamérték MAE / median
 * absolute error, intervallum lefedettség, mintaelemszám; nulla ténynél ne használj instabil MAPE-t. Kis minta esetén egyszerű … benchmark.”)
 * Dani döntései (2026-12-20): a megjelenés előtti becslés = az ELSŐ ÉV (12 hónap); a +30. és +90. napi várt részt a saját Steam-játékaink havi
 * eladási arányából (a pénzügyi 12 havi bontás görbéjéből) számoljuk; mérjük az eladást (csak saját játék) ÉS az értékelésszámot (minden figyelt játék).
 * Tiszta függvények (adatbázis nélkül) – a hívó (release-tracking) csak adminnak adja ki: a becsült számok és a saját görbe BIZALMASAK.
 */
export const FORECAST_OFFSETS = [30, 90, 365] as const;
export type FOffset = (typeof FORECAST_OFFSETS)[number];
export type Measure = 'eladas' | 'ertekeles';
export const MEASURE_LABEL: Record<Measure, string> = { eladas: 'Eladás (db)', ertekeles: 'Értékelésszám' };

/** Kis mintánál nem mondunk hibaszámot (mint a medianIf), 5 alatt a szám mellé „kevés adat” jelzés kerül. */
export const MIN_N = 3;
export const FEW_N = 5;

/**
 * Az első év mekkora része várható a megjelenés utáni +N. napig: +365 → 1; +30 → az 1. hónap aránya; +90 → az első 3 hónapé.
 * Görbe nélkül (nincs olyan saját játék, amelynek mind a 12 hónapja lezárt) a +30 / +90 nem mérhető → null.
 */
export function expectedShare(offset: FOffset, curve: number[] | null): number | null {
  if (offset === 365) return 1;
  if (!curve || curve.length !== 12 || curve.some((x) => !Number.isFinite(x) || x < 0)) return null;
  const s = offset === 30 ? curve[0] : curve[0] + curve[1] + curve[2];
  return s > 0 ? s : null;
}

export function scaleRange(r: Range3, share: number): Range3 {
  return { pesszimista: Math.round(r.pesszimista * share), alap: Math.round(r.alap * share), optimista: Math.round(r.optimista * share) };
}

/**
 * Értékelésszám-becslés a Publisher Score-ból: ugyanaz az alap, amiből a darabszám-becslés indul – a hasonló (azonos boltbeli) játékok
 * értékelésszámának alsó negyede / mediánja / felső negyede. Legalább 3 hasonló játék kell (mint a pontozásnál), különben nincs becslés.
 */
export function reviewEstimate(peers: { store?: string | null; reviews?: number | null }[] | null | undefined, store: string | null | undefined): Range3 | null {
  if (!peers || !store) return null;
  const xs = peers.filter((p) => p.store === store && typeof p.reviews === 'number' && Number.isFinite(p.reviews) && p.reviews >= 0).map((p) => p.reviews as number);
  if (xs.length < 3) return null;
  const p25 = quantile(xs, 0.25), p50 = quantile(xs, 0.5), p75 = quantile(xs, 0.75);
  if (p25 === null || p50 === null || p75 === null) return null;
  return { pesszimista: Math.round(p25), alap: Math.round(p50), optimista: Math.round(p75) };
}

export type FCheck = {
  measure: Measure; offset: FOffset;
  share: number | null;            // az első év várt része ezen a napon (null: nincs saját görbe a +30 / +90-hez)
  expected: Range3 | null;          // a becslés erre a napra arányosítva
  actual: number | null;            // a tény (null: még nem tartunk itt / nincs adat)
  verdict: Verdict | null;
  absError: number | null;          // |tény − alap| (MAPE-t nem számolunk: 0 ténynél instabil)
};

export function makeCheck(measure: Measure, offset: FOffset, estimate: Range3 | null, curve: number[] | null, actual: number | null): FCheck {
  const share = estimate ? expectedShare(offset, curve) : null;
  const expected = estimate && share !== null ? scaleRange(estimate, share) : null;
  const ok = expected !== null && actual !== null && Number.isFinite(actual);
  return { measure, offset, share, expected, actual, verdict: ok ? verdictOf(expected!, actual!) : null, absError: ok ? Math.abs(actual! - expected!.alap) : null };
}

export type FStats = {
  measure: Measure; offset: FOffset; n: number;
  inside: number; under: number; over: number;
  coveragePct: number | null;       // a tény hányszor esett a pesszimista–optimista sávba (%)
  mae: number | null;               // átlagos abszolút hiba (az alap becsléshez)
  medae: number | null;             // abszolút hiba mediánja
  few: boolean;                     // 5 alatti minta – a szám csak tájékoztató
};

const med = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Összesítés mérésenként és naponként; csak a teljes (becslés + tény) párok számítanak. 3 alatt a hibaszám null. */
export function errorStats(checks: FCheck[]): FStats[] {
  const out: FStats[] = [];
  for (const measure of ['eladas', 'ertekeles'] as Measure[]) {
    for (const offset of FORECAST_OFFSETS) {
      const c = checks.filter((x) => x.measure === measure && x.offset === offset && x.verdict !== null && x.absError !== null);
      const n = c.length, inside = c.filter((x) => x.verdict === 'savon_belul').length;
      const errs = c.map((x) => x.absError!);
      const enough = n >= MIN_N;
      out.push({
        measure, offset, n, inside, under: c.filter((x) => x.verdict === 'alatta').length, over: c.filter((x) => x.verdict === 'felette').length,
        coveragePct: enough ? r1((inside / n) * 100) : null,
        mae: enough ? r1(errs.reduce((a, b) => a + b, 0) / n) : null,
        medae: enough ? r1(med(errs)) : null,
        few: n < FEW_N,
      });
    }
  }
  return out;
}
