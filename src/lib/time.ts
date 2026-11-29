// Minden dátum Europe/Budapest időzónában jelenik meg.
export const TZ = 'Europe/Budapest';

export function fmtDateTime(d: Date | string | null | undefined): string {
  if (!d) return '';
  const x = typeof d === 'string' ? new Date(d) : d;
  return new Intl.DateTimeFormat('hu-HU', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(x);
}

export function fmtShort(d: Date | string | null | undefined): string {
  if (!d) return '';
  const x = typeof d === 'string' ? new Date(d) : d;
  const now = new Date();
  const sameDay = budapestDay(x) === budapestDay(now);
  return new Intl.DateTimeFormat('hu-HU', sameDay
    ? { timeZone: TZ, hour: '2-digit', minute: '2-digit' }
    : { timeZone: TZ, month: 'short', day: 'numeric' }).format(x);
}

export function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  const x = typeof d === 'string' ? new Date(d.length === 10 ? d + 'T12:00:00Z' : d) : d;
  return new Intl.DateTimeFormat('hu-HU', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric' }).format(x);
}

/** YYYY-MM-DD a budapesti naptár szerint */
export function budapestDay(d: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
