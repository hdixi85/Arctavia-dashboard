-- Dani 2026-12-18: új önálló téma „Elakadt levelezés lezárása” (a partner ≥ 3 levele után a kétszer kért anyag sem jött meg, vagy a projekt már nem
-- releváns) – csak a játék kipróbálása előtt; alapból jóváhagyásos (KI), admin kapcsolja be (kapu nélkül is). A chat indoklása (closing: fajta + szó
-- szerinti idézetek) a tervezeten; az app a betöltéskor ellenőrzi.
-- 081: a fejlesztő ág 074–075-öt használja; 080 a hibajavító ágé (egyeztetve 2026-12-18).
ALTER TABLE autonomy_categories DROP CONSTRAINT IF EXISTS autonomy_categories_key_check;
ALTER TABLE autonomy_categories ADD CONSTRAINT autonomy_categories_key_check
  CHECK (key IN ('elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas', 'nemleges', 'lezaras'));
INSERT INTO autonomy_categories (key, count_reason) VALUES ('lezaras', 'Új téma') ON CONFLICT (key) DO NOTHING;
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS closing jsonb;
