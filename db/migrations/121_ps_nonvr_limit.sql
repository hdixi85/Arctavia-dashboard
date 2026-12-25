-- Első szűrés: a nem VR-játékok (és az ismeretlen platformúak) határa 50, a VR-játékoké marad 45 (Dani 2026-12-25).
-- A meglévő pontokat az app magától újraszámolja a mentett adatokból (a régi értékelés megmarad); a Claude nem kapja meg őket még egyszer, levél nem megy ki tőle.
INSERT INTO app_settings (key, value) VALUES ('publisher_score.recalc', '{"rubric": 7, "nonVr": 50}')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
