/** 5.3 önállósági témák – külön fájlban, hogy a szabálytár (coach.ts) körkörös import nélkül használhassa. */
export const CATEGORIES = ['elso_pitch', 'store_link', 'creator_rutin', 'utankovetes'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CAT_LABEL: Record<Category, string> = {
  elso_pitch: 'Első válasz egy játékbeküldésre',
  store_link: 'Store link / anyag bekérése',
  creator_rutin: 'Rutin creator-kérdés',
  utankovetes: 'Utánkövetés',
};
