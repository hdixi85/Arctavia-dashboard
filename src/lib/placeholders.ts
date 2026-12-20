/**
 * Kitöltetlen sablonrészek felismerése – kliensen (szerkesztő) és szerveren (generálás, betöltés, kötegelt és egyedi küldés
 * előtti ellenőrzés) ugyanaz a szabály. Ilyen résszel tervezet nem lehet jóváhagyható (V1.8, 5.6.3).
 */
export const PLACEHOLDER_RE = /\[[^\]\n]{2,}\]/g;
/** Kitöltendő rész: szögletes zárójeles utasítás / hiányzó érték (pl. „[ide írd a választ]”, „[összeg]”, „[add the date]”).
 *  Nem számít annak az idézett tárgy-címke vagy név (pl. „[Pitch]”, „[EXTERNAL]”, „[Meta Quest]”): utasítószó és kisbetűs szó nélküli jelölés. */
const PH_WORDS = /(?<![\p{L}\d])(ide|írd|írja|kitöltendő|kitölt\p{L}*|összeg|százalék|dátum|határidő|név|neve|link|díj\p{L}*|ár|időpont|add|insert|fill|enter|tbd|todo|xx+|amount|percentage|percent|date|name|fee|price|number|placeholder|confirm)(?![\p{L}\d])|…|\.\.\./iu;
/** Sablonváltozó és szerkesztési maradvány: {{name}}, {name}, <<date>>, önálló TODO / TBD / FIXME / XXX (nagybetűvel). */
const TEMPLATE_VAR = /\{\{[^}\n]{1,60}\}\}|(?<![\p{L}\d{])\{[a-z_][a-z0-9_.]{0,40}\}(?!\})|<<[^>\n]{1,60}>>/giu;
/** QA 2026-12-19: nagybetűs sablon-főnév zárójelben („[Game Title]”, „[Developer]”, „[Steam Page]”) – a tárgy-címke („[Pitch]”, „[EXTERNAL]”, „[Meta Quest]”) nem ilyen. */
const PH_NOUN = /(?<![\p{L}\d])(game|title|developer|studio|company|team|platform|page|url|website|email|e-mail|recipient|sender|signature|channel|creator|partner|contact|position|role|genre|release|your|their)(?![\p{L}\d])/iu;
/** Üres kitöltő vonal és kacsacsőrös változó: „Hi ___,”, „Hi <name>,” (az e-mail-cím a @ miatt nem ilyen). */
const BLANKS = /_{3,}|<[a-z][a-z ]{1,29}>/giu;   // 2026-12-20 (átnézés): „<Name>”, „<Developer Name>” is
const EDIT_MARK = /(?<![\p{L}\d])(TODO|TBD|FIXME|XXX)(?![\p{L}\d])/gu;

export function placeholders(body: string): string[] {
  const bracket = (body.match(PLACEHOLDER_RE) ?? []).filter((m) => { const inner = m.slice(1, -1).trim(); return PH_WORDS.test(inner) || PH_NOUN.test(inner) || (/\s/.test(inner) && inner.split(/\s+/).some((w) => /^\p{Ll}{2,}$/u.test(w))); });
  // a szögletes zárójelen belüli TODO/TBD-t már a zárójeles rész jelzi – ne számoljuk kétszer
  const rest = body.replace(PLACEHOLDER_RE, ' ');
  return [...bracket, ...(rest.match(TEMPLATE_VAR) ?? []), ...(rest.match(EDIT_MARK) ?? []), ...(rest.match(BLANKS) ?? [])];
}

/** Egy tervezet szövege teljes-e: nincs benne kitöltetlen rész. Üres szöveg sem teljes. (A tárgyat a partner szála adja, azt nem vizsgáljuk.) */
export function incompleteParts(body: string): string[] {
  if (!body.trim()) return ['(üres szöveg)'];
  return [...new Set(placeholders(body))];
}
