-- Publisher Score 7. szabályverzió (Dani 2026-12-25): új súlyok, külön PC- és VR-mérce, arányos első szűrés, csak Windows-build = 0 pont.
-- A meglévő pontokat az app a mentett chat-bemenetből magától újraszámolja (a régi értékelés megmarad); a Claude nem kapja meg őket még egyszer.
INSERT INTO app_settings (key, value) VALUES ('publisher_score.recalc', '{"rubric": 7}')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
