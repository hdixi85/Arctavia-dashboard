/**
 * Tájékoztató címkék a választervezetre (nem blokkolják a küldést): ha a válaszunk időpontot vagy pénzügyi tartalmat
 * tartalmaz, a felhasználó ránézhet. Determinisztikus szabályok, nem AI.
 */
export type DraftTag = 'idopont' | 'penzugy';
export const TAG_LABEL: Record<DraftTag, string> = { idopont: 'Időpont', penzugy: 'Pénzügy' };

const TIME = new RegExp([
  '\\b\\d{1,2}[:.]\\d{2}\\b', '\\b\\d{4}-\\d{2}-\\d{2}\\b', '\\b\\d{1,2}(st|nd|rd|th)?\\s+(of\\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)',
  '\\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|next week|this week|end of (the )?(week|month)|by (mon|tue|wed|thu|fri))',
  '\\b(hétfő|kedd|szerda|csütörtök|péntek|szombat|vasárnap|holnap|jövő héten|ezen a héten|hét végéig|hónap végéig)',
  '\\b(january|february|march|april|june|july|august|september|october|november|december|január|február|március|április|május|június|július|augusztus|szeptember|október|november|december)\\b',
  '\\b(call|meeting|hívás|megbeszélés|találkozó)\\b',
].join('|'), 'i');
const MONEY = /(€|\$|£|\b(eur|usd|huf|gbp)\b|\bft\b|\d\s?%|\b(fee|fees|price|pricing|budget|revenue|rev[- ]?share|royalt|funding|fund|invest|payment|invoice|advance|recoup|minimum guarantee|mg\b|díj|ár(ak|at)?\b|költség|költségvetés|bevétel|finansz|befektet|fizetés|számla|előleg))/i;

/** A [kitöltendő] részeket nem számoljuk tartalomnak (azok úgyis blokkolnak). */
export function draftTags(body: string): DraftTag[] {
  const text = body.replace(/\[[^\]\n]{2,}\]/g, ' ');
  const tags: DraftTag[] = [];
  if (TIME.test(text)) tags.push('idopont');
  if (MONEY.test(text)) tags.push('penzugy');
  return tags;
}

/** Első megkeresésnél (még nem írtunk nekik) csak a valóban kockázatos jelölés blokkol; a pénzügyi/vállalási téma csak címke. */
export const BLOCKING_FIRST_CONTACT = new Set(['jogi', 'tisztazatlan', 'szerzodes']);
