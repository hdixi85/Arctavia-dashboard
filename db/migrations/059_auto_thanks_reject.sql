-- 5.3 + 5. fejezet „Automatikus első válaszok” (köszönő/nyugtázó üzenet, pitch elutasítása) – Dani 2026-12-16:
-- két új önálló téma; admin kapu nélkül is bekapcsolhatja (tudatos eltérés az 5.3-tól, Dani: „Kapu nélkül”). Alapból jóváhagyásos.
ALTER TABLE autonomy_categories DROP CONSTRAINT IF EXISTS autonomy_categories_key_check;
ALTER TABLE autonomy_categories ADD CONSTRAINT autonomy_categories_key_check
  CHECK (key IN ('elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas'));
INSERT INTO autonomy_categories (key, count_reason) VALUES ('koszono', 'Új téma'), ('elutasitas', 'Új téma') ON CONFLICT (key) DO NOTHING;

-- a chat utasítása változott (új témák, többedik levélváltás) → a meglévő, el nem küldött tervezetek egyszer újra a chathez kerülnek besorolásra
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "új önálló témák (köszönő / elutasítás) – régi tervezetek újrabesorolása"}'::jsonb);
