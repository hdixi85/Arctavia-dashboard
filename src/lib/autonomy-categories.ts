/** 5.3 önállósági témák – külön fájlban, hogy a szabálytár (coach.ts) körkörös import nélkül használhassa. */
export const CATEGORIES = ['elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas', 'nemleges', 'lezaras', 'qa_visszajelzes', 'build_elobb', 'folytatas'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CAT_LABEL: Record<Category, string> = {
  elso_pitch: 'Első válasz egy játékbeküldésre',
  store_link: 'Store link / anyag bekérése',
  creator_rutin: 'Rutin creator-kérdés',
  utankovetes: 'Utánkövetés',
  koszono: 'Köszönő / átnézzük válasz',
  elutasitas: 'Pitch elutasítása',
  nemleges: 'Udvarias nemleges válasz',
  lezaras: 'Elakadt levelezés lezárása',
  qa_visszajelzes: 'Visszajelzés a fejlesztőnek a tesztelés után',
  build_elobb: 'Üzleti kérdés Steam- / Quest-build nélkül',
  folytatas: 'Folytatás: rutin válasz egy futó levelezésben',
};
/**
 * Témák, ahol a kapuhoz nem kötelező a próbakör-eset (Dani döntése, 2026-12-15: „B”): a régi levelezésben szinte nincs creator-levél,
 * ezért a próbakör itt nem adhat esetet. Ilyenkor az élő jóváhagyásokból jön a 20 eset / 90% / 0 kritikus; ha van próbakör-eset, annak is ≥90% kell.
 */
export const PROBA_OPTIONAL: readonly Category[] = ['creator_rutin', 'koszono', 'elutasitas', 'nemleges', 'lezaras', 'qa_visszajelzes', 'build_elobb', 'folytatas'];
/**
 * Témák, ahol admin a kapu teljesülése nélkül is bekapcsolhatja az önálló küldést (Dani döntése, 2026-12-15: „A” – tudatos eltérés az 5.3-tól,
 * mert ezekben a témákban kevés eset jön). Kritikus hiba után itt is tilt; a számok és a hiányzó feltételek továbbra is látszanak.
 */
export const GATE_OPTIONAL: readonly Category[] = ['creator_rutin', 'utankovetes', 'koszono', 'elutasitas', 'nemleges', 'lezaras', 'qa_visszajelzes', 'build_elobb', 'folytatas'];
/**
 * Köszönő / átnézzük és Pitch elutasítása (Dani 2026-12-16; a leírás 5. fejezete az automatikus első válaszok között sorolja fel mindkettőt):
 * kapu és próbakör nélkül is bekapcsolható (Dani: „Kapu nélkül”). Az elutasítás csak akkor mehet ki magától, ha a játék legutóbbi Publisher Score-ja
 * szerint az előszűrés nem ment át (a legjobb esetben sem éri el a küszöböt) – ezt a küldés előtt az app ellenőrzi.
 */
