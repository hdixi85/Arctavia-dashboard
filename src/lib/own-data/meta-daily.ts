import { createHash } from 'node:crypto';
import { entryText, readZip, XlsxError } from './xlsx';

/**
 * A Meta havi pénzügyi jelentésének olvasása (ZIP, naponta egy CSV). Hivatalos leírás, ellenőrizve 2026-12-29:
 * developers.meta.com/vr/resources/publish-financial-reports („CSV reports format”). Tiszta számítás, adatbázis nélkül.
 *  - a sor első mezője a sorfajta: RH (jelentés fejléce), SH, CH (oszlopnevek), SD (adat), SF, RF (vége);
 *  - az oszlopneveket mindig a CH sorból vesszük (a Meta előre jelzi, hogy a sorrend változhat);
 *  - a darab és az összeg előjelét a Meta szorzói adják; ami nem illik a leírásra, az HIBA – nem találgatunk, és a hibás nap nem kerül be.
 */
export const MAX_META_BYTES = 10_000_000;
export const COEF: Record<string, number> = { S: 1, R: -1, C: -1, D: 0, K: 1, J: 0, N: -1 };
export class MetaFileError extends Error { constructor(message: string) { super(message); this.name = 'MetaFileError'; } }

export type MetaRow = { appId: string; action: string; country: string; count: number; units: number; net: number; dev: number };
export type MetaDay = { companyId: string; day: string; timezone: string | null; rows: MetaRow[]; checksum: string };

/** Egy sor mezői: vessző választja el, a vesszőt tartalmazó mező idézőjelben (a vessző után szóköz is lehet). */
export function splitLine(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  for (;;) {
    while (line[i] === ' ' || line[i] === '\t') i++;
    let v = '';
    if (line[i] === '"') {
      for (i++; i < line.length; i++) {
        if (line[i] !== '"') v += line[i];
        else if (line[i + 1] === '"') { v += '"'; i++; } else { i++; break; }
      }
      while (i < line.length && line[i] !== ',') i++;
    } else {
      const e = line.indexOf(',', i);
      v = line.slice(i, e < 0 ? undefined : e).trim();
      i = e < 0 ? line.length : e;
    }
    out.push(v);
    if (line[i] !== ',') return out;
    i++;
  }
}

const NEED = ['date', 'app_id', 'action_type', 'count', 'recv_usd_amount', 'dev_usd_amount', 'tax_usd_amount'];
const num = (s: string | undefined) => (s !== undefined && /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(s) ? Number(s) : null);
/** A Meta a visszatérítést a leírás szerint pozitív összeggel, −1-es szorzóval adja; ha már negatív, nem fordítjuk vissza. */
const signed = (coef: number, x: number) => (coef === 0 ? 0 : coef < 0 ? -Math.abs(x) : x);

export function parseDaily(text: string, name: string): MetaDay {
  const bad = (why: string): never => { throw new MetaFileError(`${name}: ${why}`); };
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  const rh = lines.length ? splitLine(lines[0]) : [];
  if (rh[0] !== 'RH') bad('nem a Meta napi pénzügyi jelentése (hiányzik a fejléc).');
  if (rh[2] !== 'daily_detail') bad('nem napi részletező jelentés.');
  const company = rh[1], from = /^(\d{4}-\d{2}-\d{2})/.exec(rh[3] ?? '')?.[1], to = /^(\d{4}-\d{2}-\d{2})/.exec(rh[4] ?? '')?.[1];
  if (!company || !from || from !== to) bad('nem olvasható, melyik napról szól.');
  const timezone = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} (.+)$/.exec(rh[3])?.[1]?.slice(0, 64) ?? null;
  let cols: string[] | null = null, end = false;
  const seen = new Set<string>();
  const sums = new Map<string, MetaRow>();
  for (const l of lines.slice(1)) {
    const f = splitLine(l);
    if (f[0] === 'SH') { cols = null; if (f[2] && f[2] !== 'payment_detail') bad(`ismeretlen szakasz („${f[2].slice(0, 40)}”).`); continue; }
    if (f[0] === 'CH') {
      cols = f.slice(1);
      const miss = NEED.filter((c) => !cols!.includes(c));
      if (miss.length) bad(`hiányzó oszlop: ${miss.join(', ')}.`);
      continue;
    }
    if (f[0] === 'RF') { end = true; continue; }
    if (f[0] === 'SF') continue;
    if (f[0] !== 'SD') bad(`ismeretlen sorfajta („${(f[0] ?? '').slice(0, 20)}”).`);
    if (!cols) bad('adatsor oszlopnevek nélkül.');
    if (f.length - 1 !== cols!.length) bad('egy adatsor mezőinek száma nem egyezik az oszlopokéval.');
    const get = (c: string) => { const i = cols!.indexOf(c); return i < 0 ? '' : f[i + 1]; };
    if (seen.has(l) && get('payment_id')) continue;   // szó szerint ugyanaz a sor (fizetési azonosítóval együtt) csak egyszer számít
    seen.add(l);
    const action = get('action_type'), coef = COEF[action];
    const count = num(get('count')), recv = num(get('recv_usd_amount')), dev = num(get('dev_usd_amount')), tax = num(get('tax_usd_amount'));
    if (coef === undefined) bad(`ismeretlen művelet („${action.slice(0, 10)}”).`);
    if (!get('app_id') || !/^\d{4}-\d{2}-\d{2}$/.test(get('date')) || count === null || recv === null || dev === null || tax === null) bad('hibás vagy hiányzó érték egy adatsorban.');
    const c = get('geo_country'), country = /^[A-Z]{2}$/.test(c) ? c : '';
    const k = `${get('app_id')}|${action}|${country}`;
    const r = sums.get(k) ?? { appId: get('app_id'), action, country, count: 0, units: 0, net: 0, dev: 0 };
    r.count += count!; r.units += coef * Math.abs(count!) + 0;
    r.net += signed(coef, Math.abs(recv!) - Math.abs(tax!)); r.dev += signed(coef, dev!);
    sums.set(k, r);
  }
  if (!end) bad('a fájl csonka (hiányzik a jelentés vége).');
  return { companyId: company, day: from!, timezone, rows: [...sums.values()], checksum: createHash('sha256').update(text).digest('hex') };
}

/** A letöltött ZIP (vagy egyetlen kicsomagolt CSV) napjai. Bármelyik hibás nap → az egész fájl hibás, semmi nem kerül be félig. */
export function parseMetaFile(buf: Buffer): MetaDay[] {
  if (!buf.length) throw new MetaFileError('Üres fájl.');
  if (buf.length > MAX_META_BYTES) throw new MetaFileError('Túl nagy fájl (legfeljebb 10 MB).');
  let days: MetaDay[];
  if (buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50) {
    try {
      const zip = readZip(buf);
      const names = [...zip.keys()].filter((n) => /\.csv$/i.test(n) && !/(^|\/)(__MACOSX\/|\._)/.test(n));
      if (!names.length) throw new MetaFileError('A ZIP-ben nincs CSV – ez nem a havi jelentés („Monthly Report (.csv)”).');
      if (names.length > 40) throw new MetaFileError('A ZIP-ben túl sok fájl van – egyszerre egy havi jelentést tölts fel.');
      days = names.map((n) => parseDaily(entryText(buf, zip, n)!, n.split('/').pop()!.slice(0, 80)));
    } catch (e) {
      if (e instanceof XlsxError) throw new MetaFileError('A ZIP nem olvasható (sérült, jelszavas vagy túl nagy).');
      throw e;
    }
  } else days = [parseDaily(buf.toString('utf8'), 'A fájl')];
  const keys = days.map((d) => `${d.companyId}|${d.day}`);
  if (new Set(keys).size !== keys.length) throw new MetaFileError('Ugyanaz a nap kétszer szerepel a fájlban.');
  return days.sort((a, b) => a.day.localeCompare(b.day));
}
