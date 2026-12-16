-- Publisher Score 4. szabályverzió (Dani 2026-12-16): részpontok, új Platform szempont, háromlépcsős küszöb.
-- Dani döntése: első szűrés 40, félúti ellenőrzés (emberi teszt után) 60, végső kapu 80 – tudatos eltérés a V1.8 9.-től (ott előszűrés 60, félúti lépcső nincs).
-- A mentett beállításokban is átírjuk (a régi és az új kulcson), a többi érték (mércék stb.) marad.
UPDATE app_settings SET value = value || '{"prescreen": 40, "midpoint": 60}'::jsonb, updated_at = now()
 WHERE key IN ('publisher_score.settings', 'publisher_score.thresholds') AND coalesce((value->>'final')::numeric, 80) >= 60;
-- A worker (rescoreDue) a meglévő pontokat a chat korábbi bemenetéből azonnal újraszámolja az új szabállyal (a régi értékelés megmarad),
-- a chat pedig a szabályverzió miatt (3 → 4) minden szálat újra megkap teljes újrapontozásra.
INSERT INTO app_settings (key, value, updated_at) VALUES ('publisher_score.recalc', '{"reason": "rubric 4"}', now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
