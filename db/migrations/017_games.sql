-- 1a: Játékadatbázis – egy adatlap egy játékra (pitchből, Steam-felderítésből, kézi felvitelből vagy CSV-ből),
-- forrásjelölt adatokkal és előzménnyel, állapottal, idővonallal és ötrészes pontszámmal.

CREATE TABLE games (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  norm_name     text NOT NULL,
  aliases       text[] NOT NULL DEFAULT '{}',
  developer     text NOT NULL DEFAULT '',
  platforms     text[] NOT NULL DEFAULT '{}',
  platform_group text NOT NULL DEFAULT 'egyeb' CHECK (platform_group IN ('pc', 'vr', 'mobil', 'egyeb')),
  genre         text NOT NULL DEFAULT '',
  release_state text NOT NULL DEFAULT '' ,          -- pl. „megjelent”, „hamarosan”, „early access”, „prototípus”
  has_demo      boolean NOT NULL DEFAULT false,
  region        text NOT NULL DEFAULT '',
  languages     text[] NOT NULL DEFAULT '{}',
  origin        text NOT NULL DEFAULT 'pitch' CHECK (origin IN ('pitch', 'scout', 'kezi', 'csv')),
  stage         text NOT NULL DEFAULT 'uj_megkereses' CHECK (stage IN ('felderitve', 'uj_megkereses', 'infora_varunk', 'demora_varunk', 'belso_tesztre_var',
                  'mark_visszajelzesre_var', 'ertekeles_alatt', 'finanszirozasi_targyalas', 'szerzodeses_targyalas', 'aktiv_egyuttmukodes',
                  'elutasitott', 'felfuggesztett', 'lezart')),
  stage_by      text NOT NULL DEFAULT 'ai' CHECK (stage_by IN ('ai', 'kezi')),
  stage_reason  text NOT NULL DEFAULT '',
  stage_quote   text NOT NULL DEFAULT '',
  stage_at      timestamptz,
  ball          text NOT NULL DEFAULT '' CHECK (ball IN ('', 'nalunk', 'naluk', 'kulso')),
  next_step     text NOT NULL DEFAULT '',
  first_contact_at timestamptz,
  last_contact_at  timestamptz,
  rebuilt_key   text,                                 -- az utolsó állapot-rekonstrukció alapja (ne fusson feleslegesen)
  merged_into   uuid REFERENCES games(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);
CREATE INDEX games_norm_idx ON games(norm_name) WHERE merged_into IS NULL AND deleted_at IS NULL;

-- store-linkek, demók, trailerek, deckek; a store-azonosító / normalizált URL alapján vonunk össze
CREATE TABLE game_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('steam', 'quest', 'store', 'demo', 'trailer', 'deck', 'web', 'egyeb')),
  url         text NOT NULL,
  norm_url    text NOT NULL,
  external_id text,                                   -- Steam appid, Quest-azonosító
  source_type text NOT NULL CHECK (source_type IN ('email', 'scout', 'kezi', 'csv', 'store')),
  source_ref  text,
  source_at   timestamptz,
  checked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_id, norm_url)
);
CREATE UNIQUE INDEX game_links_ext_idx ON game_links(kind, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX game_links_norm_idx ON game_links(norm_url);

-- adatok forrással és dátummal; a régebbi érték megmarad (superseded_at), pl. 50 000 → 20 000 USD
CREATE TABLE game_facts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  field        text NOT NULL,
  value        text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('teny', 'allitas', 'becsles', 'belso')),
  source_type  text NOT NULL CHECK (source_type IN ('store', 'email', 'deck', 'kezi', 'csv', 'ai', 'belso')),
  source_ref   text,
  source_at    timestamptz,
  quote        text NOT NULL DEFAULT '',
  superseded_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_facts_game_idx ON game_facts(game_id, field, source_at);

-- nyilvános store-mutatók időben (értékelések száma, CCU) – az értékelés nem eladás
CREATE TABLE game_metrics (
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  store        text NOT NULL CHECK (store IN ('steam', 'quest')),
  day          date NOT NULL,
  reviews_total int, positive_pct numeric, ccu_avg numeric, ccu_peak int, rating numeric, rating_count int,
  PRIMARY KEY (game_id, store, day)
);

CREATE TABLE game_scores (
  game_id     uuid PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  score       int,
  coverage    int NOT NULL,                          -- a pontszám mögötti adatok lefedettsége, %
  confidence  text NOT NULL CHECK (confidence IN ('magas', 'kozepes', 'alacsony')),
  verdict     text NOT NULL CHECK (verdict IN ('teszteld', 'kerj_adatot', 'parkold')),
  parts       jsonb NOT NULL,
  basis       text NOT NULL DEFAULT '',
  at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE game_events (
  id          bigserial PRIMARY KEY,
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  at          timestamptz NOT NULL,
  kind        text NOT NULL,
  text        text NOT NULL,
  source_type text NOT NULL DEFAULT 'email',
  source_ref  text,
  dedupe_key  text,
  UNIQUE (game_id, dedupe_key)
);
CREATE INDEX game_events_game_idx ON game_events(game_id, at);

CREATE TABLE game_contacts (
  game_id  uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  email    text NOT NULL,
  name     text NOT NULL DEFAULT '',
  role     text NOT NULL DEFAULT '',
  first_at timestamptz,
  last_at  timestamptz,
  PRIMARY KEY (game_id, email)
);

-- bizonytalan egyezés: nem vonunk össze automatikusan, a felhasználó dönt
CREATE TABLE game_merge_suggestions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_a     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  game_b     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  reason     text NOT NULL,
  status     text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'osszevonva', 'elutasitva')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  UNIQUE (game_a, game_b)
);

ALTER TABLE mail_threads ADD COLUMN game_id uuid REFERENCES games(id) ON DELETE SET NULL,
                         ADD COLUMN game_checked_message_id uuid;      -- melyik levélig néztük már meg, melyik játékról szól
ALTER TABLE projects ADD COLUMN game_id uuid REFERENCES games(id) ON DELETE SET NULL;

-- felderítési források állapota (melyik aktív, mikor futott)
CREATE TABLE scout_sources (
  key        text PRIMARY KEY,
  label      text NOT NULL,
  active     boolean NOT NULL DEFAULT false,
  last_run_at timestamptz,
  last_result text NOT NULL DEFAULT ''
);
INSERT INTO scout_sources (key, label, active) VALUES
  ('pitch', 'Arctavia pitch-postafiók', true),
  ('steam_lists', 'Steam – új és hamarosan megjelenő játékok', true),
  ('kezi', 'Kézi store-link', true),
  ('csv', 'CSV-import', true),
  ('quest_lists', 'Meta Quest listák (nincs nyilvános, engedélyezett lista-forrás – csak kézi link)', false),
  ('fesztival', 'Fesztivál- és demólisták (Next Fest stb.) – még nincs automatikus forrás', false);
