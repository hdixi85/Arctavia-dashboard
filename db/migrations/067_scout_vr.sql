-- Új vizsgált VR-játékok (Dani 2026-12-17): csak VR, levelezés nélkül, videóval és Publisher Score-ral; „Érdekel / Nem érdekel”.
-- 1) Publisher Score levelezés nélkül is: a pont a játékhoz kötődik (thread_id üres, game_id kitöltve). A meglévő lekérdezések szálhoz kötnek, ezeket nem érinti.
ALTER TABLE publisher_scores ALTER COLUMN thread_id DROP NOT NULL, ADD COLUMN game_id uuid REFERENCES games(id) ON DELETE CASCADE;
ALTER TABLE publisher_scores ADD CONSTRAINT publisher_scores_target CHECK (thread_id IS NOT NULL OR game_id IS NOT NULL);
CREATE INDEX publisher_scores_game ON publisher_scores(game_id, created_at DESC) WHERE thread_id IS NULL;

-- 2) A felderített játék bolti adata (StoreCheck alakban, mint a levelezésnél), VR-jelleg, a chat profilja (fejlesztő / stúdió forrással), döntés, levélterv.
ALTER TABLE games
  ADD COLUMN store_check jsonb,
  ADD COLUMN scout_vr text CHECK (scout_vr IN ('vr_only', 'vr_supported')),
  ADD COLUMN scout_profile jsonb,
  ADD COLUMN scout_profile_at timestamptz,
  ADD COLUMN scout_decision text CHECK (scout_decision IN ('erdekel', 'nem_erdekel')),
  ADD COLUMN scout_decided_at timestamptz,
  ADD COLUMN scout_decided_by uuid REFERENCES users(id),
  ADD COLUMN scout_outreach jsonb;
CREATE INDEX games_scout_open ON games(created_at DESC) WHERE scout_decision IS NULL AND merged_into IS NULL AND deleted_at IS NULL;

-- 3) Steam VR-felderítés (minden VR-játék, a legújabbakkal kezdve; a régebbieket lapozva). A régi, nem VR-es Steam-lista kikapcsolva
--    (a már felvett nem VR-es játékok „Felderítve” állapotban maradnak – az aktív listán és az új vizsgáltak között nem jelennek meg; nem törlődnek).
ALTER TABLE scout_sources ADD COLUMN cursor int NOT NULL DEFAULT 0;
UPDATE scout_sources SET active = false WHERE key = 'steam_lists';
INSERT INTO scout_sources (key, label, active) VALUES ('steam_vr', 'Steam VR-játékok (VR Only + VR Supported)', true) ON CONFLICT (key) DO NOTHING;
-- „Érdekel” → feladat a játékhoz (forrás: jatek)
ALTER TABLE todos DROP CONSTRAINT IF EXISTS todos_source_check;
ALTER TABLE todos ADD CONSTRAINT todos_source_check CHECK (source IN ('kezi', 'level', 'projekt', 'versenytars', 'qa', 'chat', 'jatek'));
