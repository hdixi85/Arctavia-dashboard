/** 5.3 önállósági témák – külön fájlban, hogy a szabálytár (coach.ts) körkörös import nélkül használhassa. */
export const CATEGORIES = ['elso_pitch', 'store_link', 'creator_rutin', 'utankovetes'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CAT_LABEL: Record<Category, string> = {
  elso_pitch: 'Első válasz egy játékbeküldésre',
  store_link: 'Store link / anyag bekérése',
  creator_rutin: 'Rutin creator-kérdés',
  utankovetes: 'Utánkövetés',
};
/**
 * Témák, ahol a kapuhoz nem kötelező a próbakör-eset (Dani döntése, 2026-12-15: „B”): a régi levelezésben szinte nincs creator-levél,
 * ezért a próbakör itt nem adhat esetet. Ilyenkor az élő jóváhagyásokból jön a 20 eset / 90% / 0 kritikus; ha van próbakör-eset, annak is ≥90% kell.
 */
export const PROBA_OPTIONAL: readonly Category[] = ['creator_rutin'];
/**
 * Témák, ahol admin a kapu teljesülése nélkül is bekapcsolhatja az önálló küldést (Dani döntése, 2026-12-15: „A” – tudatos eltérés az 5.3-tól,
 * mert ezekben a témákban kevés eset jön). Kritikus hiba után itt is tilt; a számok és a hiányzó feltételek továbbra is látszanak.
 */
export const GATE_OPTIONAL: readonly Category[] = ['creator_rutin', 'utankovetes'];
