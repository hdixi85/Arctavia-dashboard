-- V1.6 / leírás 7.1: projektenkénti (játékonkénti) kézi versenytárslista.
-- A versenytárs is egy játék-adatlap (games), így a nyilvános bolti adatgyűjtés deduplikált: ha egy konkurens
-- több saját játékhoz is tartozik, a Steam/Meta pillanatkép egyszer készül. A lista csak kézzel bővül.

ALTER TABLE games DROP CONSTRAINT games_origin_check;
ALTER TABLE games ADD CONSTRAINT games_origin_check CHECK (origin IN ('pitch', 'scout', 'kezi', 'csv', 'versenytars'));

CREATE TABLE game_competitors (
  game_id       uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,   -- a saját / portfólió játék
  competitor_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,   -- a versenytárs adatlapja
  status        text NOT NULL DEFAULT 'aktiv' CHECK (status IN ('aktiv', 'archivalt')),
  position      int NOT NULL DEFAULT 0,
  note          text NOT NULL DEFAULT '',
  added_by      uuid REFERENCES users(id),
  added_at      timestamptz NOT NULL DEFAULT now(),
  archived_at   timestamptz,
  PRIMARY KEY (game_id, competitor_id),
  CHECK (game_id <> competitor_id)
);
CREATE INDEX game_competitors_comp_idx ON game_competitors(competitor_id);

-- Steam: a pozitív és a negatív darabszám külön (a százalék ebből számolt), a szűrő és a forrás rögzítve.
ALTER TABLE game_metrics ADD COLUMN positive int;
ALTER TABLE game_metrics ADD COLUMN negative int;
ALTER TABLE game_metrics ADD COLUMN filter text;
ALTER TABLE game_metrics ADD COLUMN source_url text;
ALTER TABLE game_metrics ADD COLUMN fetched_at timestamptz;

-- utolsó próbálkozás / utolsó sikeres lekérés boltonként: sikertelen frissítésnél az előző pillanatkép
-- „elavult”-ként látszik, nem nulla és nem friss
CREATE TABLE game_store_checks (
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  store       text NOT NULL CHECK (store IN ('steam', 'quest')),
  last_try_at timestamptz NOT NULL,
  last_ok_at  timestamptz,
  last_error  text,
  PRIMARY KEY (game_id, store)
);
