import { draftTags, legalTerms, moneyOffer } from './draft-tags';
import { maskKeys } from './keys';

/**
 * Rövid összefoglaló a tesztelőnek (Dani 2026-12-28: „ki mit láthat” → „Igen”): ugyanabból a szövegből, amit mi látunk a játékról, de pénzügyi, jogi, üzleti,
 * eladási és személyes adat nélkül. Mondatonként szűr: ami gyanús, az az egész mondat kimarad; ha semmi nem marad, nincs összefoglaló (a játék leírása akkor is látszik).
 */
const B = '(?<![\\p{L}\\p{N}])', E = '(?![\\p{L}\\p{N}])';
const BUSINESS = new RegExp([
  `${B}(pénz|finansz|büdzsé|budget|költség|bevétel|profit|nyereség|ár(at|a|át|on|ak|azás)?${E}|díj(?!nyert)|előleg|jogdíj|royalt|részesed|százalék|befektet|invest(ment|or|ál)|támogatás|támogató|kölcsön|hitel(?!es)|összeg(?!y)|forint|dollár|euró|usd|eur${E}|huf${E}|fund(s|ing|ed|raising)?${E})`,
  `${B}(kiadó|kiadás(i|á)|publish|társkiad|tárgyal|ajánlat|felvásárl|akvizíc|acqui|jogok|jogát|tulajdon|szerződ|megállapod|kizárólag|exkluzív|exclusiv|titoktart|partner(ség|i)|együttműköd|üzleti|üzlet${E}|cég|kft|bt${E}|ltd|llc|gmbh)`,
  `${B}(eladás|eladt|eladott|értékesít|sales|sold${E}|wishlist|kívánságlist|letöltés|letöltött|millió|ezer|\\d+ ?k${E})`,
  `${B}(elutasít|nem folytat|visszautasít|publisher score|pontszám|versenytárs|utánkövet|emlékeztet|válaszol|válaszunk|türelmetlen|türelmét|panasz)`,
  '\\d\\s?%', '[€$£]', '[^\\s@]+@[^\\s@]+', '(https?://|www\\.)\\S+', '\\+?\\d[\\d ()/-]{7,}\\d',
].join('|'), 'iu');
/** Az előző mondatra visszautaló kezdés: ha azt kihagytuk, ez sem érthető (és kiadhatná a kihagyottat). */
const REFERS = /^(ez|ezt|ezek|ezeket|ebből|ebben|erre|ehhez|ezért|ezzel|ennek|az utóbbi|utóbbi|cserébe|emellett|továbbá|ráadásul|így|this|these|that|it)(?!\p{L})/iu;

export function sentences(s: string): string[] {
  const out: string[] = [];
  let buf = '';
  for (const p of s.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…]["”)]?)\s+/)) {
    buf = buf ? `${buf} ${p}` : p;
    // rövidítés vagy sorszám pontja nem mondatvég
    if (/(?:^|[\s(])(?:pl|kb|ill|dr|stb|ún|max|min|db|vs|mr|ms|mrs|inc|ltd|co|\d+|\p{Lu})\.$/iu.test(buf)) continue;
    out.push(buf); buf = '';
  }
  if (buf) out.push(buf);
  return out.filter(Boolean);
}
const unsafe = (t: string) => BUSINESS.test(t) || moneyOffer(t) || legalTerms(t) || draftTags(t).includes('penzugy');

export function testerBrief(text: string | null | undefined, max = 320): string | null {
  if (!text) return null;
  let out = '', dropped = false;
  for (const s of sentences(text)) {
    // kitakart kulcs vagy félbehagyott mondat sem kell
    if (unsafe(s) || maskKeys(s) !== s || /[•█]{2,}/.test(s) || (dropped && REFERS.test(s))) { dropped = true; continue; }
    dropped = false;
    if (out && out.length + s.length + 1 > max) break;
    out = out ? `${out} ${s}` : s;
  }
  if (out.length > max) out = out.slice(0, max).replace(/\s+\S*$/, '') + '…';
  return out.length >= 20 ? out : null;
}
