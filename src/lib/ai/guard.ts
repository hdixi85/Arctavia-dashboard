/**
 * Determinisztikus védőháló: az AI nem találhat ki összeget vagy százalékot.
 * A tervezetben szereplő pénzösszeg/százalék csak akkor maradhat, ha ugyanaz a szám a szálban (vagy a tárgyban) is szerepel;
 * különben kitöltendő jelölés kerül a helyére, ami a küldést blokkolja, amíg ember ki nem tölti.
 */
const MONEY = /(?:[€$£]\s?\d[\d\s.,]*\d|[€$£]\s?\d|\d[\d\s.,]*(?:\s?(?:k|m|ezer|millió|million))?\s?(?:EUR|USD|HUF|GBP|Ft|forint|euros?|dollars?|€|\$|£))(?![\p{L}\d])/giu;
const PCT = /\d+(?:[.,]\d+)?\s?(?:%|százalék|percent)/giu;
const digits = (s: string) => s.replace(/\D/g, '').replace(/^0+/, '');

export function guardInventedFigures(body: string, sources: string[], lang: string): { body: string; replaced: string[] } {
  const known = new Set<string>();
  for (const src of sources) for (const m of src.matchAll(/\d[\d\s.,]*/g)) { const d = digits(m[0]); if (d) known.add(d); }
  const replaced: string[] = [];
  const hu = lang === 'hu';
  const swap = (re: RegExp, ph: string) => (txt: string) => txt.replace(re, (m) => {
    const d = digits(m);
    if (d && known.has(d)) return m;
    replaced.push(m.trim());
    return ph;
  });
  let out = swap(MONEY, hu ? '[összeg]' : '[amount]')(body);
  out = swap(PCT, hu ? '[százalék]' : '[percentage]')(out);
  return { body: out, replaced };
}
