-- Új vizsgált VR-játékok (Dani 2026-12-17): csak Quest VR-játék, levelezés nélkül, videóval és Publisher Score-ral; „Érdekel / Nem érdekel” (módosítható, levelet nem ír).
-- 1) Publisher Score levelezés nélkül is: a pont a játékhoz kötődik (thread_id üres, game_id kitöltve). A meglévő lekérdezések szálhoz kötnek, ezeket nem érinti.
ALTER TABLE publisher_scores ALTER COLUMN thread_id DROP NOT NULL, ADD COLUMN game_id uuid REFERENCES games(id) ON DELETE CASCADE;
ALTER TABLE publisher_scores ADD CONSTRAINT publisher_scores_target CHECK (thread_id IS NOT NULL OR game_id IS NOT NULL);
CREATE INDEX publisher_scores_game ON publisher_scores(game_id, created_at DESC) WHERE thread_id IS NULL;

-- 2) A felderített játék bolti adata (StoreCheck alakban, mint a levelezésnél), VR-jelleg, kiadó (külön a fejlesztőtől), a chat profilja
--    (fejlesztő / stúdió forrással), a csapat döntése (módosítható; a frissítés nem írja felül).
ALTER TABLE games
  ADD COLUMN store_check jsonb,
  ADD COLUMN scout_vr text CHECK (scout_vr IN ('vr_only', 'vr_supported')),
  ADD COLUMN publisher text NOT NULL DEFAULT '',
  ADD COLUMN scout_profile jsonb,
  ADD COLUMN scout_profile_at timestamptz,
  ADD COLUMN scout_decision text CHECK (scout_decision IN ('erdekel', 'nem_erdekel')),
  ADD COLUMN scout_decided_at timestamptz,
  ADD COLUMN scout_decided_by uuid REFERENCES users(id);
CREATE INDEX games_scout_open ON games(created_at DESC) WHERE scout_decision IS NULL AND merged_into IS NULL AND deleted_at IS NULL;

-- a döntések története (ki, mikor, mire változtatta) – a döntés módosítható, a régi megmarad
CREATE TABLE game_scout_decisions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id    uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  decision   text CHECK (decision IN ('erdekel', 'nem_erdekel')),          -- NULL = visszaállítva „nyitott”-ra
  previous   text CHECK (previous IN ('erdekel', 'nem_erdekel')),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_scout_decisions_game ON game_scout_decisions(game_id, decided_at DESC);

-- 3) Kizárt bolti tételek (nem kerülnek a játékok közé): csak PC-s VR, 2D app / eszköz, mod / port, Steamen Quest-változat nélkül. A felületen megnézhető; ismételt
--    frissítésnél nem nézi újra feleslegesen. Ha később Quest-változattal mégis bekerül, a sor törlődik.
CREATE TABLE scout_excluded (
  source   text NOT NULL,                 -- 'sidequest' | 'steam'
  ext_id   text NOT NULL,
  name     text NOT NULL DEFAULT '',
  url      text NOT NULL DEFAULT '',
  reason   text NOT NULL CHECK (reason IN ('csak_pc', 'nem_jatek', 'mod', 'nincs_quest')),
  detail   text NOT NULL DEFAULT '',
  seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, ext_id)
);

-- 4) Források. Steam: csak a hamarosan megjelenő VR-játékok (Dani 2026-12-17). Meta Quest („Coming soon”) és SideQuest (minden): a SideQuest adatszolgáltatásából
--    (api.sidequestvr.com – a Meta-bolt hamarosan megjelenő játékai is benne vannak, Meta-linkkel). Dani szóbeli engedélyt kapott; alapból KI – admin kapcsolja be,
--    és beírja, kitől / mikor kapta az engedélyt (permission_note). Elutasító válasznál (403 / 429) a forrás magától leáll (blocked_at).
ALTER TABLE scout_sources ADD COLUMN cursor int NOT NULL DEFAULT 0,
  ADD COLUMN permission_note text NOT NULL DEFAULT '',
  ADD COLUMN enabled_by uuid REFERENCES users(id),
  ADD COLUMN enabled_at timestamptz,
  ADD COLUMN blocked_at timestamptz;
UPDATE scout_sources SET active = false WHERE key = 'steam_lists';
UPDATE scout_sources SET label = 'Meta Quest listák – a SideQuest adatszolgáltatásán keresztül (lásd: sq_meta)' WHERE key = 'quest_lists';
INSERT INTO scout_sources (key, label, active) VALUES
  ('steam_vr', 'Steam: hamarosan megjelenő VR-játékok (csak ha Questen is megvan)', true),
  ('sq_meta', 'Meta Quest: hamarosan megjelenő játékok (a SideQuest adatszolgáltatásából)', false),
  ('sq_native', 'SideQuest: minden VR-játék', false)
ON CONFLICT (key) DO NOTHING;
