import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { StuckKind } from './ux-analysis';
import type { UxResult } from './ux-shared';

/**
 * Olvasható nevek a rögzített azonosítókhoz. A gombok felirata a forráskódból készül (scripts/ux-labels.ts, a build végén → .next/ux-labels.json),
 * tehát csak a programban szereplő, állandó felirat lehet benne – partner neve, levél vagy beírt szöveg soha.
 */
export type Labels = { ids: Record<string, string>; prefixes: Record<string, string>; texts: Record<string, string> };
const EMPTY: Labels = { ids: {}, prefixes: {}, texts: {} };
let cached: Labels | null = null;
export function labels(): Labels {
  if (cached) return cached;
  try { cached = { ...EMPTY, ...(JSON.parse(readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), '.next', 'ux-labels.json'), 'utf8')) as Labels) }; } catch { return EMPTY; }   // build nélkül az azonosító látszik
  return cached;
}
/** Tesztekhez. */
export const setLabels = (l: Labels | null) => { cached = l; };

const PAGES: Record<string, string> = {
  '/ma': 'Ma', '/feladatok': 'Feladatok', '/csapat': 'Csapat', '/hang': 'Hang', '/levelek': 'Levelek', '/levelek/:x': 'Egy levél oldala', '/levelek/onallosag': 'Önállóság', '/levelek/szabalyok': 'Szabályok',
  '/projektek': 'Projektek', '/projektek/:x': 'Egy projekt oldala', '/asztalon': 'Asztalon', '/jatekok': 'Játékok', '/jatekok?nezet=uj': 'Kereső', '/jatekok/:x': 'Egy játék adatlapja', '/jatekok/megkeresesek': 'Fejlesztő-megkeresések',
  '/jatekok/megjelenes': 'Megjelenés után', '/jatekok/figyelo': 'Játékfigyelő', '/teszteles': 'Tesztelés', '/teszteles/:x': 'Egy teszt oldala', '/kreatorok': 'Creatorok', '/kreatorok/:x': 'Egy creator adatlapja',
  '/kreatorok/kereses': 'Creator-keresés', '/kreatorok/megkeresesek': 'Creator-megkeresések', '/kreatorok/sablonok': 'Sablonok', '/marketing': 'Heti csomag', '/tartalmak': 'Tartalmak', '/tartalmak/kimutatas': 'Számok', '/tartalmak/social': 'Social',
  '/beallitasok': 'Beállítások', '/ma/lista/:x': 'Ma – egy csempe listája', '/ma/lehetosegek': 'Kiemelt lehetőségek',
};
export const pageText = (p: string) => PAGES[p] ?? PAGES[p.split('?')[0]] ?? (p.startsWith('/api/') ? 'művelet közben' : p);
/** Ismeri-e a program a felirat ellenőrzőszámát (különben a rögzítés eldobja). */
export const knownText = (h: string) => !!labels().texts[h];
export function elemText(e: string | null | undefined): string | null {
  if (!e) return null;
  if (e.startsWith('link:')) return `${pageText(e.slice(5))} ›`;
  const l = labels(), m = /^(.*)>[a-z]+#([0-9a-z]+)$/.exec(e);
  if (m) return l.texts[m[2]] ?? (m[1] || 'gomb');
  return l.ids[e] ?? Object.entries(l.prefixes).filter(([p]) => e.startsWith(p)).sort((a, b) => b[0].length - a[0].length)[0]?.[1] ?? e;
}
export const KIND_TEXT: Record<StuckKind, string> = {
  nemezt: '„Nem ezt akartam”', ismetles: 'többször nyomta meg egymás után', hiba: 'hibaüzenet jött', odavissza: 'oda-vissza lépkedett', felbehagyva: 'nem ért a végére',
  tiltott: 'letiltott gombra nyomott', lassu: '10 mp alatt nem nyílt meg', holt: 'nem gombra koppintott, többször', semmi: 'a gomb után nem történt semmi',
};
export const RESULT_TEXT: Record<UxResult, string> = { siker: 'sikerült', hiba: 'hibaüzenet', oldal: 'új oldal nyílt', valtozas: 'változott a képernyő', semmi: 'nem történt semmi', megse: 'a kérdésre „Mégse”', tiltott: 'a gomb le volt tiltva', kulso: 'külső oldal nyílt', lassu: '10 mp alatt nem nyílt meg', gyors: 'rögtön továbblépett' };
