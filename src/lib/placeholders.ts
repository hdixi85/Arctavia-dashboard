/** Kitöltendő részek felismerése – kliensen (szerkesztő) és szerveren (küldés előtti ellenőrzés) ugyanaz a szabály. */
export const PLACEHOLDER_RE = /\[[^\]\n]{2,}\]/g;
/** Kitöltendő rész: szögletes zárójeles utasítás / hiányzó érték (pl. „[ide írd a választ]”, „[összeg]”, „[add the date]”).
 *  Nem számít annak az idézett tárgy-címke vagy név (pl. „[Pitch]”, „[EXTERNAL]”, „[Meta Quest]”): utasítószó és kisbetűs szó nélküli jelölés. */
const PH_WORDS = /(?<![\p{L}\d])(ide|írd|írja|kitöltendő|kitölt\p{L}*|összeg|százalék|dátum|határidő|név|neve|link|add|insert|fill|enter|tbd|todo|xx+|amount|percentage|percent|date|name|fee|price|number|placeholder|confirm)(?![\p{L}\d])|…|\.\.\./iu;
export function placeholders(body: string): string[] {
  return (body.match(PLACEHOLDER_RE) ?? []).filter((m) => { const inner = m.slice(1, -1).trim(); return PH_WORDS.test(inner) || (/\s/.test(inner) && inner.split(/\s+/).some((w) => /^\p{Ll}{2,}$/u.test(w))); });
}
