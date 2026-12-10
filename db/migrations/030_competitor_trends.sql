-- Leírás 7.1, 3. rész: lista- és akciós ár külön, megjelenési dátum (a megjelenés óta eltelt időhöz),
-- hivatalos Steam-bejelentések, versenytárs-jelzések (duplikáció nélkül), állítható küszöbök az app_settings-ben.

ALTER TABLE game_metrics ADD COLUMN list_price numeric;      -- listaár (akció nélkül), a bolt pénznemében
ALTER TABLE game_metrics ADD COLUMN final_price numeric;     -- aktuális (akciós) ár
ALTER TABLE game_metrics ADD COLUMN discount_pct int;
ALTER TABLE game_metrics ADD COLUMN currency text;

ALTER TABLE games ADD COLUMN release_on date;                -- a bolt szerinti megjelenés (ha pontos nap ismert)

CREATE TABLE game_announcements (
  game_id       uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  store         text NOT NULL CHECK (store IN ('steam')),
  gid           text NOT NULL,                 -- a bolt bejelentés-azonosítója
  title         text NOT NULL,
  url           text NOT NULL,
  published_at  timestamptz NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, store, gid)
);
CREATE INDEX game_announcements_recent ON game_announcements(game_id, published_at DESC);

CREATE TABLE competitor_alerts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id       uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,   -- a saját játék, amelynél jelzünk
  competitor_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('ertekeles_romlas', 'ertekeles_javulas', 'ertekeles_ugras', 'uj_bejelentes')),
  dedupe        text NOT NULL UNIQUE,
  title         text NOT NULL,
  body          text NOT NULL DEFAULT '',
  details       jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX competitor_alerts_game ON competitor_alerts(game_id, created_at DESC);
