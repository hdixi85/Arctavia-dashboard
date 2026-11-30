// Budapesti falióra szerinti dátumaritmetika (téli/nyári időszámítás helyesen).
import { TZ } from './time';

type Parts = { y: number; mo: number; d: number; h: number; mi: number; s: number; wd: number };
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function budapestParts(d: Date): Parts {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '0';
  return { y: +g('year'), mo: +g('month'), d: +g('day'), h: +g('hour'), mi: +g('minute'), s: +g('second'), wd: WD[g('weekday')] };
}

/** Budapesti falióra-idő → UTC időpont */
export function fromBudapest(y: number, mo: number, d: number, h: number, mi: number, s = 0): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  // két iteráció elég az eltolás meghatározásához (DST-határon is)
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = budapestParts(new Date(t));
    const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
    t = guess - (asUtc - t);
  }
  return new Date(t);
}

export function addBudapest(d: Date, opts: { days?: number; months?: number }): Date {
  const p = budapestParts(d);
  const base = new Date(Date.UTC(p.y, p.mo - 1 + (opts.months ?? 0), p.d + (opts.days ?? 0)));
  // hónap végi túlcsordulás kezelése (pl. jan. 31 + 1 hónap → feb. utolsó napja)
  if (opts.months && base.getUTCDate() !== p.d) base.setUTCDate(0);
  return fromBudapest(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), p.h, p.mi, p.s);
}

export type Recurrence = 'egyszeri' | 'naponta' | 'munkanaponta' | 'hetente' | 'havonta';
export const RECURRENCE_LABEL: Record<Recurrence, string> = { egyszeri: 'Egyszeri', naponta: 'Naponta', munkanaponta: 'Munkanaponta', hetente: 'Hetente', havonta: 'Havonta' };

/** A következő esedékesség a megadott időpont után (kihagyott alkalmak átugrása, hogy ne jöjjön értesítés-áradat). */
export function nextOccurrence(from: Date, rec: Recurrence, after: Date): Date | null {
  if (rec === 'egyszeri') return null;
  let t = from;
  for (let i = 0; i < 1000 && t <= after; i++) {
    if (rec === 'naponta') t = addBudapest(t, { days: 1 });
    else if (rec === 'hetente') t = addBudapest(t, { days: 7 });
    else if (rec === 'havonta') t = addBudapest(t, { months: 1 });
    else if (rec === 'munkanaponta') { do { t = addBudapest(t, { days: 1 }); } while ([0, 6].includes(budapestParts(t).wd)); }
  }
  return t;
}
