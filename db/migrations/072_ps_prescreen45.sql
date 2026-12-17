-- Publisher Score: az első szűrés küszöbe 40 → 45 (Dani 2026-12-17: „legyen 45 pont”). A félúti ellenőrzés (60) és a végső kapu (80) marad.
-- Csak ott írjuk át, ahol a mentett érték a régi alapérték (40) vagy hiányzik – kézzel beállított más értéket nem bántunk.
UPDATE app_settings SET value = value || '{"prescreen": 45}'::jsonb, updated_at = now()
 WHERE key IN ('publisher_score.settings', 'publisher_score.thresholds')
   AND (value->>'prescreen' IS NULL OR (value->>'prescreen')::numeric = 40)
   AND coalesce((value->>'midpoint')::numeric, 60) >= 45;
-- A worker (rescoreDue) a meglévő pontokat a chat korábbi bemenetéből újraszámolja az új küszöbbel (szabályverzió nem változik, a chat nem pontoz újra).
INSERT INTO app_settings (key, value, updated_at) VALUES ('publisher_score.recalc', '{"reason": "prescreen 45"}', now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
