-- Az első szűrésen csak az a játék mehet át, akitől van gameplay-videó vagy megkapott Steam- / Quest-build (Dani 2026-12-26: „Eleg az egyik”).
-- A meglévő pontokat az app magától újraszámolja a mentett adatokból; a pont nem változik, a Claude nem kapja meg őket még egyszer, levél nem megy ki tőle.
INSERT INTO app_settings (key, value) VALUES ('publisher_score.recalc', '{"rubric": 7, "nonVr": 50, "proof": true}')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
