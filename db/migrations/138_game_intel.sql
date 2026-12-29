-- „Amit eddig megtudtunk” (Dani 2026-12-29: „az uj levelenek a tartalma is sok informaciot hordoz de nem tudom hova tesszuk/mentodik”; „Epitsd meg de pl vannak benne kepek …
-- azok elemzese is nagyon fontos”): a Claude kiolvassa a levelekből és a képekből az adatokat, utánanéz a játék előéletének, és az Asztalra került játékhoz tanácsot ír.

-- a levelezés utolsó, már feldolgozott bejövő levele (NULL: még nem; a régi leveleket is feldolgozzuk)
ALTER TABLE mail_threads ADD COLUMN intel_message_id uuid;
-- melyik játékhoz olvastuk ki: ha a levelezés másik játékhoz kerül, újra ki kell olvasni
ALTER TABLE mail_threads ADD COLUMN intel_game_id uuid;
ALTER TABLE mail_threads ADD COLUMN intel_at timestamptz;

-- egy levelezésben több játék: a fő játék a mail_threads.game_id, a többi itt (saját adatlappal)
CREATE TABLE thread_games (
  thread_id  uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  game_id    uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, game_id)
);
CREATE INDEX thread_games_game ON thread_games (game_id);

-- képről leolvasott adat: a kép (levél + sorszám) visszanézhető, mert az app a képet nem tudja szövegként ellenőrizni
ALTER TABLE game_facts DROP CONSTRAINT game_facts_source_type_check;
ALTER TABLE game_facts ADD CONSTRAINT game_facts_source_type_check CHECK (source_type IN ('store', 'email', 'deck', 'kezi', 'csv', 'ai', 'belso', 'kep'));
ALTER TABLE game_facts ADD COLUMN source_idx int;

CREATE TABLE mail_image_notes (
  message_id uuid NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  idx        int NOT NULL,
  game_id    uuid REFERENCES games(id) ON DELETE SET NULL,
  kind       text NOT NULL CHECK (kind IN ('eladas', 'jatekosok', 'jatekkep', 'terv', 'egyeb')),
  reading    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, idx)
);

-- játékonként: előélet (webes forrással, idézettel) és tanács az Asztalon lévő játékhoz
CREATE TABLE game_intel (
  game_id     uuid PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  history     jsonb NOT NULL DEFAULT '[]',
  history_at  timestamptz,
  advice      jsonb,
  advice_at   timestamptz,
  advice_key  text
);
