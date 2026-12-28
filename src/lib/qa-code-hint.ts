/**
 * Mit kapott a tesztelő: hosszú termékkulcsot vagy a Meta rövid promóciós kódját? (Dani 2026-12-27: a tesztelő szerint „az új játék kódja túl rövid lesz”.)
 * A Meta fejlesztői leírása szerint az egyedi promóciós kód = a fejlesztő előtagja + véletlen végződés, és vásárláskor („at checkout”) kell megadni; nem termékkulcs.
 * https://developers.meta.com/horizon/resources/monetization-custom-promo-codes/
 */
export const looksLikePromo = (key: string, platform: string) => platform === 'meta_quest' && key.replace(/-/g, '').length < 16 && !/^[A-Z0-9]{4,6}(?:-[A-Z0-9]{4,6}){2,}$/i.test(key);
export const PROMO_HINT = 'Ez a formája szerint promóciós kód, nem termékkulcs – ezért rövid. A Meta boltban nyisd meg a játékot, indítsd el a vásárlást, és ott, a fizetésnél írd be. A kulcsbeváltó oldal valószínűleg nem fogadja el.';

/** Melyik játékhoz szól a kód: „promo code X to try Sample Beats” → „Sample Beats”. Csak a kód utáni, nagybetűs név; ha nem egyértelmű: null. */
export function gameOfCode(body: string, key: string): string | null {
  const at = body.indexOf(key);
  if (at < 0) return null;
  const after = body.slice(at + key.length, at + key.length + 160).replace(/[*_"„”“]/g, '').replace(/\s+/g, ' ');
  const m = /^[\s).,:;–—-]{0,4}(?:to|for)\s+(?:(?:try|play|test|download|install|get|access|check out)\s+(?:out\s+)?)?((?:[A-Z0-9][\p{L}\p{N}'’&:-]*)(?:\s+(?:(?:of|the|and|in|to)\s+)?[A-Z0-9][\p{L}\p{N}'’&:-]*){0,5})/u.exec(after);
  const name = m?.[1].replace(/[:’'-]+$/, '').trim() ?? '';
  return name.length >= 3 && !/^(?:Meta|Quest|Steam|Oculus|VR|You|Your|The|Free|I)$/i.test(name) && !/^(?:Meta|Oculus) (?:Quest|Store|Horizon)/i.test(name) ? name : null;
}
