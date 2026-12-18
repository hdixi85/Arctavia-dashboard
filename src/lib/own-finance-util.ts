/**
 * Ma oldal – saját eladások blokk (BIZALMAS, csak admin): tiszta számítások, adatbázis nélkül.
 * Időablak: az utolsó teljes adatnapig visszafelé N nap, összevetve az előtte lévő N nappal.
 * Becsült / pótolt érték nincs: ami nincs az adatban, az 0 (nap) vagy null (változás).
 */

export const dayAdd = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export type Window = { from: string; to: string };
/** Az utolsó `len` nap `end`-ig (bezárólag), és az azt megelőző `len` nap. */
export function windows(end: string, len: number): { cur: Window; prev: Window } {
  return { cur: { from: dayAdd(end, -(len - 1)), to: end }, prev: { from: dayAdd(end, -(2 * len - 1)), to: dayAdd(end, -len) } };
}

/** Összeg egy ablakra (napi sorokból; a nap nélküli sor 0). */
export function sumIn<T extends { day: string }>(rows: T[], w: Window, pick: (r: T) => number): number {
  let s = 0;
  for (const r of rows) if (r.day >= w.from && r.day <= w.to) s += pick(r);
  return s;
}

/** Változás %-ban, egészre kerekítve; csak ha az előző időszak pozitív (0-ról vagy negatívról nincs értelmes %). */
export function changePct(cur: number, prev: number): number | null {
  if (!(prev > 0)) return null;
  return Math.round(((cur - prev) / prev) * 100);
}

/**
 * Kívánságlista: az alkalmazások közös utolsó napja (a legrégebbi „utolsó nap”, így egyik sem hiányzik a végéről).
 * Ami a legfrissebbnél több mint `lagDays` nappal régebbi (pl. tartós letöltési hiba), az kimarad – különben az egész blokk a múltban ragadna;
 * a kimaradtakat a felület megnevezi.
 */
export function commonLastDay<T extends { last: string | null }>(apps: T[], lagDays = 7): { last: string | null; used: T[]; lagging: T[] } {
  const xs = apps.filter((a): a is T & { last: string } => !!a.last);
  if (!xs.length) return { last: null, used: [], lagging: [] };
  const max = xs.map((a) => a.last).sort().at(-1)!;
  const floor = dayAdd(max, -lagDays);
  const used = xs.filter((a) => a.last >= floor), lagging = xs.filter((a) => a.last < floor);
  return { last: used.map((a) => a.last).sort()[0], used, lagging };
}

/** Az előző hónap első napja ('YYYY-MM-01'). */
export function prevMonth(month: string): string {
  const [y, m] = month.slice(0, 7).split('-').map(Number);
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
}
