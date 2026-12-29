-- Használhatóság (Dani 2026-12-29: „nezze hogy melyik gomb utan mit nyomtunk … es hoa sikerult/nem sikerult eljutnunk”).
-- Csak a program saját jelölései kerülnek ide (oldal mintája, gomb azonosítója, eredmény, szerep) – beírt szöveg, levél, kulcs, keresőszó, név, belső azonosító soha.
CREATE TABLE ux_events (
  sid     uuid NOT NULL,             -- egy használat (30 perc szünet után új); felhasználóhoz nem kötjük, csak a szerepét tároljuk
  n       int NOT NULL,              -- hányadik lépés
  at      timestamptz NOT NULL,
  role    text NOT NULL,
  kind    text NOT NULL CHECK (kind IN ('oldal', 'gomb', 'koppintas', 'muvelet', 'nemezt')),
  page    text NOT NULL,             -- pl. /levelek/:x
  pn      int NOT NULL DEFAULT 0,    -- hányadik különböző oldal ebben a használatban (azonosító nélkül is látszódjon az oda-vissza lépkedés)
  elem    text,                      -- data-testid, vagy a felirat ellenőrzőszáma
  result  text CHECK (result IN ('siker', 'hiba', 'oldal', 'valtozas', 'semmi', 'megse', 'tiltott', 'kulso', 'lassu', 'gyors')),
  act     text,                      -- a művelet fajtája (rögzített szólistából)
  status  int,
  PRIMARY KEY (sid, n)
);
CREATE INDEX ux_events_at ON ux_events (at);   -- időszak lekérdezése és a 90 napos törlés

-- heti lista: a legrosszabb elakadások, a Claude javaslata és Dani döntése
CREATE TABLE ux_findings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start    date NOT NULL,
  key           text NOT NULL,
  rank          int NOT NULL,
  kind          text NOT NULL,
  page          text NOT NULL,
  elem          text,
  goal          text,
  n             int NOT NULL,
  kinds         jsonb NOT NULL,
  roles         text[] NOT NULL,
  cases         jsonb NOT NULL,
  suggestion    text,
  suggested_at  timestamptz,
  decision      text CHECK (decision IN ('javitsuk', 'nem_kell')),
  decided_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (week_start, key)
);
