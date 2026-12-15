-- 2026-12-15 (Dani: „Szeretném, ha a kettő szinkronban lenne… ha nem kell rá válasz, akkor simán tegye olvasottá”; választása: „Csak ami nem kell”).
-- Automatikus olvasottság: csak ami nem igényel választ (hírlevél / tájékoztató, „Nem kell válasz”, „Később”, megválaszolt, törölt) – itt és a Gmailben.
-- A válaszra váró olvasatlan marad, amíg a válasz el nem megy. Tudatos eltérés a V1.8 alapértékétől (KI); a Beállításokban admin átállíthatja.
INSERT INTO app_settings (key, value, updated_at) VALUES ('inbox.auto_read', '"nem_kell"'::jsonb, now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('auto_read_set', 'setting', NULL, '{"on": true, "mode": "nem_kell", "reason": "Dani döntése 2026-12-15 (migráció 057)"}'::jsonb);
