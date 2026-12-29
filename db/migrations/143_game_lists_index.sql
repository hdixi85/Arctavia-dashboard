-- A Kereső / Játékok / Elutasított listák és számlálóik játékonként keresik a levelezést és a projektet (2026-12-29: index nélkül 1000 játéknál 6 mp).
CREATE INDEX IF NOT EXISTS mail_threads_game_idx ON mail_threads (game_id) WHERE game_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS projects_game_idx ON projects (game_id) WHERE game_id IS NOT NULL;
-- A rövid, sok feltételű listákon a lekérdezés-fordítás (JIT) többe kerül, mint amennyit hoz (300 ms → 20 ms). Ha nincs rá jog, a listák akkor is működnek.
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET jit = off', current_database());
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'jit beállítása kihagyva';
END $$;
