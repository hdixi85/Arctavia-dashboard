-- Leírás 7.1, 2. rész: szöveges értékelés-minta és projekt-összevetés (a chat elemzi, az app ellenőrzi).
-- A játékos azonosítóját (steamid) NEM tároljuk; csak a szöveget és a nem azonosító jellemzőket.

CREATE TABLE store_reviews (
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  store        text NOT NULL CHECK (store IN ('steam')),
  review_id    text NOT NULL,                 -- a bolt értékelés-azonosítója (recommendationid)
  lang         text NOT NULL DEFAULT '',
  voted_up     boolean NOT NULL,
  created_at   timestamptz NOT NULL,
  playtime_min int,                           -- játékidő az értékeléskor (perc)
  free         boolean,                       -- ingyen kapta (kulcs) – torzíthat
  early_access boolean,
  votes_up     int,
  text         text NOT NULL,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, store, review_id)
);
CREATE INDEX store_reviews_game ON store_reviews(game_id, created_at DESC);

CREATE TABLE competitor_analyses (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'gyujtes' CHECK (status IN ('gyujtes', 'chatre_var', 'kesz', 'hiba')),
  auto         boolean NOT NULL DEFAULT false,    -- heti automatikus kérés
  requested_by uuid REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  collected_at timestamptz,
  finished_at  timestamptz,
  sample       jsonb NOT NULL DEFAULT '{}',       -- játékonként: az elemzésre küldött értékelés-azonosítók + lefedettség
  result       jsonb,                             -- ellenőrzött eredmény (a darabszámokat az app számolja)
  error        text
);
CREATE UNIQUE INDEX competitor_analyses_one_open ON competitor_analyses(game_id) WHERE status IN ('gyujtes', 'chatre_var');

-- javaslatok döntése (a javaslat nem elfogadott roadmap): elfogadva / elutasítva
CREATE TABLE competitor_action_decisions (
  analysis_id uuid NOT NULL REFERENCES competitor_analyses(id) ON DELETE CASCADE,
  idx         int NOT NULL,
  status      text NOT NULL CHECK (status IN ('elfogadva', 'elutasitva')),
  decided_by  uuid REFERENCES users(id),
  decided_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (analysis_id, idx)
);
