-- Kiadói profil (Dani 2027-01-01: „legördülő kifejtős rész a publisherükről … zöld / narancs / piros”). Egy sor = egy cég (kiadó vagy saját kiadásnál a fejlesztő).
-- Forrás: vrdb.app stúdióoldal + a Steam nyilvános kiadó-keresője; csak olvasás. Csak tájékoztat: pontot, döntést, levelet nem érint.
CREATE TABLE publisher_profiles (
  key        text PRIMARY KEY,               -- studioKey(név)
  name       text NOT NULL,
  size       jsonb,                          -- StudioSize + steamTotal; NULL = a forrás még nem válaszolt
  checked_at timestamptz NOT NULL DEFAULT now()
);
-- melyik cég profilja kell a játékhoz (a worker számolja a bolti adatból, naponta újra)
ALTER TABLE games ADD COLUMN publisher_target text, ADD COLUMN publisher_target_at timestamptz;
