import { placeholders } from './placeholders';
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
/**
 * Pénzügyi szavak – teljes szóként (2026-12-17 javítva: a régi minta szóvég-határ nélkül a szavak elejére is illeszkedett, így a „feedback”, „Feel free”,
 * „Thanks in advance”, „investigate”, „fundamental”, „díjnyertes” is „pénzügy” lett, és megállította az önálló küldést). Unicode-betűhatár (a \b az ékezetnél nem jó).
 */
const B = '(?<![\\p{L}\\p{N}])', E = '(?![\\p{L}\\p{N}])';
const EN_FIN = 'fees?|budgets?|budgeting|revenues?|rev(enue)?[- ]?shares?|royalt(y|ies)|funding|funds?|funded|fundraising|invest(s|ing|ed|ments?|ors?)?|payments?|invoices?|invoic(ed|ing)'
  + '|upfront|advances|(an|the|any|upfront|no) advance|advance (payment|against)|recoup(s|ed|ing|ment)?|minimum guarantees?|mg';
const HU_FIN = 'díj(?!nyert)\\p{L}*|költség\\p{L}*|bevétel\\p{L}*|finansz\\p{L}*|befektet\\p{L}*|fizetés\\p{L}*|fizetni|fizetünk|fizetne\\p{L}*'
  + '|számla|számlát|számlája|számláját|számlák|számlázás\\p{L}*|előleg\\p{L}*';
const CUR = `€|\\$|£|${B}(eur|usd|huf|gbp|ft)${E}|\\d\\s?%`;
const HU_PRICE = 'ár|ára|árat|árát|áron|árak|árakat|árazás\\p{L}*';
const MONEY = new RegExp(`(${CUR}|${B}(${EN_FIN}|prices?|priced|pricing|${HU_PRICE}|${HU_FIN})${E})`, 'iu');

/** A [kitöltendő] részeket nem számoljuk tartalomnak (azok úgyis blokkolnak). 2026-12-20 (átnézés): csak azokat, amiket a kitöltendő-felismerő
 *  tényleg annak lát – a „[$5,000]” vagy „[30%]” nem kitöltendő, ezért összegként számít. */
function dropPlaceholderBrackets(body: string): string {
  const ph = new Set(placeholders(body));
  return body.replace(/\[[^\]\n]{2,}\]/g, (m) => (ph.has(m) ? ' ' : m));
}
export function draftTags(body: string): DraftTag[] {
  const text = dropPlaceholderBrackets(body);
  const tags: DraftTag[] = [];
  if (TIME.test(text)) tags.push('idopont');
  if (MONEY.test(text)) tags.push('penzugy');
  return tags;
}

/**
 * 5.3 AUTO-küldés pénzügyi szűrője (Dani 2026-12-15). A „Pénzügy” címke (MONEY) már attól megjelenik, hogy a válaszunk
 * megkérdezi a játék tervezett árát (ezt Dani szabálya kéri minden anyagbekérésnél) – ez nem pénzügyi ajánlat, ezért magától
 * kimehet. Önálló küldést továbbra is megállít: összeg, pénznem, százalék, ár mellett szám, és minden pénzügyi kifejezés
 * (díj, költségvetés, bevétel, bevételmegosztás, jogdíj, finanszírozás, befektetés, fizetés, számla, előleg, minimumgarancia).
 */
/** QA 2026-12-19: kiírt pénznem, költség, bevételmegosztási arány, fizetés-ígéret, „30k” – ezek is pénzügyi ajánlatok. */
const EN_FIN_MORE = 'dollars?|euros?|forints?|pounds|costs?|compensat\\p{L}*|(revenue|rev|profit|net)[- ]?splits?|\\d{1,2}\\s?/\\s?\\d{1,2}(\\s?(split|revenue|rev|share|in (your|our) favou?r))|pay(ing|s)? (you|for|out|up)|(we|i)( will| would| can| could|\'ll)? pay';
const MONEY_STRICT = new RegExp(`(${CUR}|${B}(${EN_FIN}|${HU_FIN}|${EN_FIN_MORE})${E}|\\d{2,}\\s?k${E}|${B}(prices?|priced|pricing)${E}[^.\\n]{0,40}\\d)`, 'iu');
/** Magyar „ár” + szám (a \b ékezetes betűnél nem működik, ezért Unicode-betűhatár). */
const HU_PRICE_NUM = /(?<!\p{L})(ár|ára|árat|árát|áron|árak|árakat)(?!\p{L})[^.\n]{0,40}\d/iu;

/** Van-e a válaszban pénzügyi ajánlat / összeg (nem csak az ár megkérdezése)? A [kitöltendő] rész nem számít (az úgyis blokkol). */
/**
 * Dani 2026-12-18 (5A): a „nincs beküldési / értékelési díj” mondat (a 100. közös szabály válasza) nem pénzügyi ajánlat – ezt az egy mondattípust
 * a pénzügy-szűrő kihagyja. Csak tagadó mondat, szám és pénznem nélkül (pl. „There is no submission or review fee.”, „Nincs beküldési díj.”).
 */
const NO_FEE = /(?<![\p{L}])(no|not|never|without|free of|nincs|nem kell|nem kérünk|nem számolunk|díjmentes|ingyenes)(?![\p{L}])[^.!?\n]{0,80}(?<![\p{L}])(fees?|charges?|díj\p{L}*)(?![\p{L}])|(?<![\p{L}])(fees?|díj\p{L}*)(?![\p{L}])[^.!?\n]{0,40}(?<![\p{L}])(nincs|nem kell|free|waived)(?![\p{L}])/iu;
const SUBMISSION = /(submi|review|evaluat|apply|application|pitch|beküld|értékel|átnéz|jelentkez)/iu;
function dropNoFeeSentences(t: string): string {
  // csak maga a „nincs … díj” kifejezés marad ki – a mondat többi része (pl. „…; a bevételmegosztásról később”) továbbra is számít
  const G = new RegExp(NO_FEE.source, 'giu');
  return t.split(/(?<=[.!?])\s+|\n/).map((x) => (NO_FEE.test(x) && SUBMISSION.test(x) && !/[\d€$£%]/.test(x) ? x.replace(G, ' ') : x)).join('\n');
}
export function moneyOffer(body: string): boolean {
  const t = dropNoFeeSentences(dropPlaceholderBrackets(body));
  return MONEY_STRICT.test(t) || HU_PRICE_NUM.test(t);
}

/**
 * Önálló küldésnél pénzügy miatt megáll-e a tervezet: ha a válasz pénzügyi ajánlatot / összeget tartalmaz, vagy a „Pénzügy”
 * címke nem a válasz szövegéből jön (hanem a bejövő levél pénzügyi jelöléséből – pl. finanszírozást kértek).
 */
export function autoMoneyBlocked(body: string, tags: string[]): boolean {
  if (moneyOffer(body)) return true;
  return tags.includes('penzugy') && !draftTags(body).includes('penzugy');
}

/** Első megkeresésnél (még nem írtunk nekik) csak a valóban kockázatos jelölés blokkol; a pénzügyi/vállalási téma csak címke. */
export const BLOCKING_FIRST_CONTACT = new Set(['jogi', 'tisztazatlan', 'szerzodes']);

/**
 * Dani 2026-12-17 (5A): szerződés, NDA, kizárólagosság (vagy term sheet / szándéknyilatkozat) a levélben → az önálló küldés megáll, ember dönt.
 * Szerveroldali ellenőrzés – külső AI módban a chat kockázati jelölésére nem hagyatkozunk. Teljes szóként (a „contractor” vagy az „exclusively on Quest” nem számít).
 */
const LEGAL = new RegExp(`${B}(contracts?|agreements?|NDAs?|non[- ]?disclosure|N\\.D\\.A|exclusivity|exclusive (deal|rights?|publishing|publishers?|terms?|licen[cs](e|ing)|agreement|partnership|contract|distribution)|contractual(ly)?|term[- ]sheets?|heads of terms|letters? of intent|LOI|MOU|memorandum of understanding|licen[cs]ing (deal|terms)|IP (rights|ownership|transfer)|buy-?outs?|szerződés\\p{L}*|megállapodás\\p{L}*|titoktartás\\p{L}*|kizárólagos\\p{L}*|exkluzív\\p{L}*|exkluzivitás\\p{L}*)${E}`, 'iu');
export function legalTerms(...texts: string[]): boolean {
  return texts.some((t) => LEGAL.test(t ?? ''));
}
/** Melléklet szövege: csak ha maga az irat szerződés / NDA / term sheet – egy pitch deckben elejtett „agreement” vagy „exclusive” szó nem állítja meg a rutin választ (2026-12-28). */
const DOC_LEGAL = new RegExp(`${B}(NDA|non[- ]?disclosure|confidentiality agreement|(this|publishing|licen[cs]e|license|development|distribution) agreement|term[- ]sheet|heads of terms|letter of intent|memorandum of understanding|governing law|hereinafter|titoktartási|szándéknyilatkozat|(kiadói|megbízási|licenc)?szerződés)${E}`, 'iu');
export function documentLegal(docs: string[]): boolean {
  return docs.some((t) => DOC_LEGAL.test(t ?? ''));
}

/** Egy levelezés bejövő oldalán (szöveg, tárgy, mellékletnév, melléklet) van-e jogi vagy pénzügyi feltétel – közös a döntési javaslatnál és a tesztelés utáni visszajelzésnél. */
export type InboundMail = { body: string; subject: string; names: string[]; docs: string[] };
export function legalOrMoney(ms: InboundMail[]): boolean {
  return ms.some((m) => legalTerms(m.body, m.subject, m.names.join('\n')) || moneyOffer(m.body) || moneyOffer(m.subject) || documentLegal(m.docs));
}

/**
 * Dani 2026-12-22 („build_elobb” téma): a partner konkrét aláírandó iratot kér vagy küld (NDA, term sheet, szándéknyilatkozat, „sign the agreement”,
 * csatolt szerződés). A puszta „acquisition”, „rights”, „agreement” szó nem ilyen.
 */
const SIGN = new RegExp(`${B}(NDAs?|non[- ]?disclosure|confidentiality agreements?|term[- ]sheets?|letters? of intent|LOI|docusign|titoktartás\\p{L}*|szándéknyilatkozat\\p{L}*|aláír\\p{L}*|(counter)?sign(ed|ing|ature)?(?! ?(in|up|of|on)${E}))${E}`
  + `|${B}(attach(ed|ing)?|enclosed|draft|send(ing)? (you )?(the|a|our))${E}[^.\\n]{0,40}${B}(contracts?|agreements?)${E}|${B}(contracts?|agreements?)${E}[^.\\n]{0,40}${B}(attached|enclosed)${E}`, 'iu');
export function asksToSign(text: string): boolean {
  return SIGN.test(text);
}

/**
 * Dani 2026-12-30 (első levelünk és a „folytatas” téma): ígér-e a MI válaszunk valamit, amiről ember dönt – kiadás, együttműködés elfogadása,
 * hívás / találkozó időpontja, határidő. A tagadó mondat („we can't commit to a partnership”) nem ígéret.
 */
const COMMIT = new RegExp(`${B}((we|i)('d| would| will|'ll| are| can)?( be)?( happy| glad| pleased| ready| excited| delighted| keen)?( to)? (publish|sign|fund|finance|invest|accept|partner with|move forward with (a|the) (deal|partnership)|guarantee|promise)|we (agree to|have decided|decided|want to publish)|(schedule|book|set up|arrange|jump on|hop on) (a|an|the) (\\p{L}+ )?(call|meeting|chat)|let's (meet|talk|schedule|have a call)|within \\d+ (hours?|days?|weeks?|business days?)|by (monday|tuesday|wednesday|thursday|friday|next week|the end of)|vállaljuk|megígérjük|kiadjuk|elfogadjuk|időpontot)${E}`, 'iu');
const NEGATED = new RegExp(`${B}(not|no|cannot|never|unable|until|nem|sem|nincs)${E}|n['’]t${E}`, 'iu');
export function commits(body: string): boolean {
  return body.replace(/’/g, "'").split(/(?<=[.!?])\s+|\n/).some((x) => COMMIT.test(x) && !NEGATED.test(x));
}
/**
 * Dani 2026-12-19-i szabálya szerint későbbi pénzkérésnél azt írjuk: „ebben a szakaszban nem vállalunk finanszírozást, az értékelés után térünk vissza rá”.
 * Az ilyen – szám és pénznem nélküli, nemet mondó vagy az értékelés utánra halasztó – mondat nem ajánlat (csak az első levelünknél és a „folytatas” témában hagyjuk figyelmen kívül, 2026-12-30).
 */
const DEFER = new RegExp(`${B}((do|does|did|can|could|will|would) ?(not|n't)|cannot|not able to|unable to|only (be )?(discuss\\p{L}*|consider\\p{L}*|look\\p{L}*)|(discuss\\p{L}*|talk\\p{L}*|look\\p{L}*|come back|return)${E}[^.!?]{0,60}${B}after)${E}`, 'iu');
export function moneyOfferBeyondDeferral(body: string): boolean {
  return moneyOffer(body.replace(/’/g, "'").split(/(?<=[.!?])\s+|\n/).filter((x) => /[\d€$£%]/.test(x) || !DEFER.test(x) || commits(x)).join('\n'));
}
