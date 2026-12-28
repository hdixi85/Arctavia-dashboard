/** Cégadatok ellenőrzése – tiszta függvények (a kliens is importálhatja). Dani 2026-12-28. */
export const CHECK_FROM_USD = 300_000;
export type CheckFact = { text: string; url: string; quote: string };
export type CheckRevenue = { amount: number; currency: string; year: number; kind: 'beszamolo' | 'ceg'; usd: number | null; rateDate: string | null; url: string; quote: string };
export type CheckFacts = { company: CheckFact | null; country: CheckFact | null; founded: CheckFact | null; headcount: CheckFact | null; revenue: CheckRevenue | null };
export type StudioCheck = { key: string; name: string; legal_name: string; facts: CheckFacts; official_revenue_usd: number | null; official_year: number | null; checked_at: string };

/** A hivatalos éves bevétel legfeljebb két évvel ezelőtti lehet, hogy döntsön; a régebbi csak látszik. */
export const YEARS_BACK = 2;
export const officialCounts = (c: Pick<StudioCheck, 'official_revenue_usd' | 'official_year'> | null | undefined, now = new Date()): boolean =>
  !!c && c.official_revenue_usd !== null && c.official_year !== null && c.official_year >= now.getFullYear() - YEARS_BACK;

const MULT: [RegExp, number][] = [[/^(k|thousand|ezer)$/i, 1e3], [/^(m|mn|mio|million|millió|millio)$/i, 1e6], [/^(bn|b|billion|milliárd|milliard)$/i, 1e9]];
/** Benne van-e az összeg az idézetben („€3.2 million”, „3 245 678 EUR”, „1.234.567”)? Kerekítésnyi (0,5%) eltérés belefér, más nem. */
export function amountInQuote(amount: number, quote: string): boolean {
  if (!(amount > 0)) return false;
  for (const m of quote.matchAll(/(\d(?:[\d.,'’\s\u00a0\u202f]*\d)?)\s*(thousand|ezer|million|millió|millio|mio|mn|billion|milliárd|milliard|bn|[kmb])?(?![\p{L}])/giu)) {
    const raw = m[1].replace(/['’\s\u00a0\u202f]/g, ''), mult = m[2] ? MULT.find(([re]) => re.test(m[2]))?.[1] ?? 1 : 1;
    const dec = /^(.*)[.,](\d{1,3})$/.exec(raw), whole = Number(raw.replace(/[.,]/g, ''));
    // 1–2 jegy az utolsó elválasztó után mindig tizedes; 3 jegy csak szorzó („3.245 million”) mellett lehet az
    const vals = dec && dec[2].length < 3 ? [Number(`${dec[1].replace(/[.,]/g, '')}.${dec[2]}`)] : [whole, ...(dec && mult > 1 ? [Number(`${dec[1].replace(/[.,]/g, '')}.${dec[2]}`)] : [])];
    if (vals.some((v) => Number.isFinite(v) && Math.abs(v * mult - amount) <= amount * 0.005)) return true;
  }
  return false;
}
const SIGNS: Record<string, RegExp> = { USD: /\$|usd|dollar/i, EUR: /€|\beur/i, GBP: /£|\bgbp|pound/i, HUF: /\bhuf\b|\bft\b|forint/i, JPY: /¥|\bjpy|\byen\b/i, PLN: /\bpln\b|zł/i, CZK: /\bczk\b|kč/i, SEK: /\bsek\b|\bkr\b/i };
export const currencyInQuote = (cur: string, quote: string) => (SIGNS[cur] ?? new RegExp(`\\b${cur}\\b`, 'i')).test(quote);

export type CompanyLine = { label: string; text: string; url: string | null; quote: string };
export function companyLines(c: StudioCheck): CompanyLine[] {
  const f = c.facts, r = f.revenue;
  const line = (label: string, x: CheckFact | null | undefined, text = x?.text): CompanyLine => (x ? { label, text: text || x.text, url: x.url, quote: x.quote } : { label, text: 'nem található', url: null, quote: '' });
  return [line('Cég', f.company, c.legal_name), line('Ország', f.country), line('Alapítás', f.founded), line('Létszám', f.headcount),
    r ? { label: 'Bevétel', url: r.url, quote: r.quote, text: `${r.year}: ${Math.round(r.amount).toLocaleString('hu-HU')} ${r.currency} (${r.kind === 'beszamolo' ? 'éves beszámoló / cégjegyzék' : 'a cég saját közlése'})` }
      : { label: 'Bevétel', text: 'nem található', url: null, quote: '' }];
}
