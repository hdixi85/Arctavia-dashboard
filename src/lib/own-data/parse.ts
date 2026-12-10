/**
 * Saját havi platformadat (leírás 15.) – CSV-feldolgozás adatbázis nélkül (a felület és a tesztek is használják).
 * Szabályok: hiányzó mező null (nem 0); a szám a megadott tizedesjellel értelmezhető, különben hibás sor;
 * negatív érték hiba; havi adat (egy játék + platform + hónap egyszer); az összesítő sor nem adat, hanem egyeztetés.
 */

export const FIELDS = ['game', 'month', 'currency', 'units', 'gross', 'net', 'refund_units', 'refund_amount', 'list_price', 'avg_price',
  'wishlist_adds', 'wishlist_deletes', 'wishlist_purchases', 'wishlist_balance', 'reviews_total', 'rating', 'ad_spend', 'influencer_cost', 'note'] as const;
export type Field = (typeof FIELDS)[number];
export const NUMERIC: ReadonlySet<Field> = new Set(['units', 'gross', 'net', 'refund_units', 'refund_amount', 'list_price', 'avg_price', 'wishlist_adds', 'wishlist_deletes',
  'wishlist_purchases', 'wishlist_balance', 'reviews_total', 'rating', 'ad_spend', 'influencer_cost']);
export const MONEY: ReadonlySet<Field> = new Set(['gross', 'net', 'refund_amount', 'list_price', 'avg_price', 'ad_spend', 'influencer_cost']);
export const INTEGER: ReadonlySet<Field> = new Set(['units', 'refund_units', 'wishlist_adds', 'wishlist_deletes', 'wishlist_purchases', 'wishlist_balance', 'reviews_total']);

export const FIELD_LABEL: Record<Field, string> = {
  game: 'Játék (név vagy store-azonosító)', month: 'Hónap', currency: 'Deviza', units: 'Eladott darab', gross: 'Bruttó bevétel', net: 'Nettó bevétel',
  refund_units: 'Visszatérített darab', refund_amount: 'Visszatérített összeg', list_price: 'Listaár', avg_price: 'Átlagos eladási ár',
  wishlist_adds: 'Kívánságlista: új', wishlist_deletes: 'Kívánságlista: törölt', wishlist_purchases: 'Kívánságlista: vásárlás', wishlist_balance: 'Kívánságlista: állomány (hó végén)',
  reviews_total: 'Értékelések száma', rating: 'Értékelés (csillag / %)', ad_spend: 'Hirdetési költés', influencer_cost: 'Influencer-költség', note: 'Megjegyzés / kampány',
};

/** Fejléc-tippek (kisbetűs, ékezet nélkül). Csak javaslat: a felhasználó a leképezést átállíthatja. */
const HINTS: [Field, RegExp][] = [
  ['month', /^(month|honap|date|datum|period|idoszak)$/],
  ['game', /^(game|jatek|title|cim|product|termek|app|appid|app id|product id)$/],
  ['currency', /^(currency|deviza|penznem)$/],
  ['refund_units', /(refund|return|visszaterit).*(unit|db|darab|qty)|^(refunds|returns)$/],
  ['refund_amount', /(refund|return|visszaterit).*(amount|revenue|osszeg|usd|eur|huf)/],
  ['units', /^(units|units sold|net units|net units sold|sold|darab|eladott darab|eladas db|db)$/],
  ['gross', /(gross|brutto)/],
  ['net', /(^net$|net revenue|net sales|netto)/],
  ['list_price', /(list price|base price|listaar|alapar)/],
  ['avg_price', /(avg|average|atlag).*(price|ar)/],
  ['wishlist_adds', /wishlist.*(add|uj)/],
  ['wishlist_deletes', /wishlist.*(delet|remov|torol)/],
  ['wishlist_purchases', /wishlist.*(purchas|activation|vasarl|convert)/],
  ['wishlist_balance', /wishlist.*(balance|total|allomany|outstanding)/],
  ['reviews_total', /^(reviews|review count|ertekelesek|ertekelesek szama)$/],
  ['rating', /^(rating|ertekeles|stars|csillag)$/],
  ['ad_spend', /(ad spend|ads|hirdetes|advertising)/],
  ['influencer_cost', /(influencer|creator)/],
  ['note', /^(note|megjegyzes|campaign|kampany)$/],
];
export const normHead = (h: string) => h.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[()[\]_]/g, ' ').replace(/\s+/g, ' ').trim();

export function guessMapping(headers: string[]): Partial<Record<Field, string>> {
  const out: Partial<Record<Field, string>> = {};
  const used = new Set<string>();
  for (const [f, re] of HINTS) {
    if (out[f]) continue;
    const h = headers.find((x) => !used.has(x) && re.test(normHead(x)));
    if (h) { out[f] = h; used.add(h); }
  }
  return out;
}

/** CSV → fejléc + sorok. Elválasztó: ; , vagy tabulátor (az első sorból). Idézőjeles mező támogatott (soron belül). */
export function parseTable(text: string, maxRows = 5000): { headers: string[]; rows: string[][]; truncated: boolean } {
  const lines = text.replace(/^﻿/, '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (!lines.length) return { headers: [], rows: [], truncated: false };
  const first = lines[0];
  const count = (c: string) => first.split(c).length - 1;
  const sep = count('\t') > 0 && count('\t') >= count(';') && count('\t') >= count(',') ? '\t' : count(';') > count(',') ? ';' : ',';
  const split = (l: string) => {
    const out: string[] = []; let cur = '', inQ = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === '"') { if (inQ && l[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
      else if (ch === sep && !inQ) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map((x) => x.trim());
  };
  const headers = split(first).map((h, i) => h || `oszlop ${i + 1}`);
  const body = lines.slice(1);
  return { headers, rows: body.slice(0, maxRows).map(split), truncated: body.length > maxRows };
}

/** Tizedesjel felismerése a számszerű cellákból: ha a „x,yy” alak gyakoribb, vessző; különben pont. */
export function detectDecimal(cells: string[]): ',' | '.' {
  let comma = 0, dot = 0;
  for (const c of cells) {
    const v = c.replace(/[\s  ]/g, '');
    if (/^-?[\d.]*\d,\d{1,2}$/.test(v)) comma++;
    else if (/^-?[\d,]*\d\.\d{1,2}$/.test(v)) dot++;
  }
  return comma > dot ? ',' : '.';
}

/** Szám a megadott tizedesjellel. Üres → null; értelmezhetetlen → NaN (hibás sor, nem találgatunk). */
export function parseNumber(raw: string, decimal: ',' | '.'): number | null {
  let v = raw.replace(/[\s  ]/g, '').replace(/^(\$|€|£|USD|EUR|HUF|Ft)|(\$|€|£|USD|EUR|HUF|Ft)$/gi, '');
  if (v === '' || v === '-' || v === '–') return null;
  if (decimal === ',') v = v.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  else v = v.replace(/,(?=\d{3}(\D|$))/g, '');
  return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  januar: 1, februar: 2, marcius: 3, aprilis: 4, majus: 5, junius: 6, julius: 7, augusztus: 8, szeptember: 9, oktober: 10, november: 11, december: 12,
  maj: 5, okt: 10, szept: 9,
};
/** Hónap → 'YYYY-MM-01'. Elfogadott: 2024-03, 2024-03-15, 2024.03, 2024. 03., 03/2024, Mar 2024, March 2024, 2024. március. Más → null. */
export function parseMonth(raw: string): string | null {
  const s = normHead(raw).replace(/\.$/, '');
  let y: number | null = null, m: number | null = null;
  let r = /^(\d{4})[-./ ]+\s*(\d{1,2})(?:[-./ ]+\s*\d{1,2})?\.?$/.exec(s);
  if (r) { y = +r[1]; m = +r[2]; }
  else if ((r = /^(\d{1,2})[/.-](\d{4})$/.exec(s))) { m = +r[1]; y = +r[2]; }
  else if ((r = /^([a-z]+)\.? (\d{4})$/.exec(s))) { m = MONTHS[r[1]] ?? MONTHS[r[1].slice(0, 3)] ?? null; y = +r[2]; }
  else if ((r = /^(\d{4})\.? ([a-z]+)\.?$/.exec(s))) { y = +r[1]; m = MONTHS[r[2]] ?? MONTHS[r[2].slice(0, 3)] ?? null; }
  if (!y || !m || m < 1 || m > 12 || y < 2000 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, '0')}-01`;
}

export const TOTAL_ROW = /^(total|totals|grand total|sum|osszesen|osszes|mindosszesen)$/;
