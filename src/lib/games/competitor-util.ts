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
