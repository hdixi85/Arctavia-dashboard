-- Dani 2026-12-18 (QA, 2A): új önálló téma „Udvarias nemleges válasz” (szolgáltatói ajánlat, állásjelentkezés, diák tanácskérése, csak konzolos játék,
-- a partner visszalépése). Alapból jóváhagyásos (KI) – admin kapcsolja be, kapu nélkül is (mint a köszönő / elutasítás).
-- 080: a fejlesztő ág 074–075-öt használja, a 076–079 neki fenntartva (egyeztetve 2026-12-18).
ALTER TABLE autonomy_categories DROP CONSTRAINT IF EXISTS autonomy_categories_key_check;
ALTER TABLE autonomy_categories ADD CONSTRAINT autonomy_categories_key_check
  CHECK (key IN ('elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas', 'nemleges'));
INSERT INTO autonomy_categories (key, count_reason) VALUES ('nemleges', 'Új téma') ON CONFLICT (key) DO NOTHING;

-- a chat utasítása változott (új téma, NDA → ember dönt) → a meglévő, el nem küldött tervezetek egyszer újra a chathez kerülnek besorolásra
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "QA 2026-12-18: új téma (udvarias nemleges válasz), NDA → ember dönt – régi tervezetek újrabesorolása"}'::jsonb);
