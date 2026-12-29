-- Második forrás az új Quest-játékokhoz: a vrdb.app „New Releases” listája (Dani 2026-12-29: „hogyhogy nem került fel a listámra?” → terv jóváhagyva).
-- Ok: a SideQuest listájából sok Meta-játék hiányzik (mérés 2026-12-29: az elmúlt 90 nap 2079 Quest-játékából 1103).
-- Engedély: a vrdb.app szóban engedélyezte (Dani, 2026-12-29). Naponta egyszer, 3 mp szünettel; elutasításnál a forrás magától leáll.
CREATE TABLE quest_new_releases (
  meta_id      text PRIMARY KEY,               -- a Meta-bolt azonosítója (meta.com/experiences/<id>)
  name         text NOT NULL,
  developer    text NOT NULL DEFAULT '',
  publisher    text NOT NULL DEFAULT '',
  genres       text[] NOT NULL DEFAULT '{}',
  release_on   date NOT NULL,
  rating       numeric,
  rating_count int NOT NULL DEFAULT 0,
  trailer      text,
  image        text,
  vrdb_url     text NOT NULL,
  verdict      text CHECK (verdict IN ('felveve', 'ismert', 'kizart')),   -- NULL = még nem került sorra
  game_id      uuid REFERENCES games(id) ON DELETE SET NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  seen_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quest_new_open ON quest_new_releases (release_on DESC) WHERE verdict IS NULL;

INSERT INTO scout_sources (key, label, active, permission_note, enabled_at) VALUES
  ('quest_new', 'Meta Quest: az elmúlt 90 napban megjelent játékok (a vrdb.app listájából)', true, 'vrdb.app, szóban (Dani, 2026-12-29)', now())
ON CONFLICT (key) DO NOTHING;
