-- Mentett szűrők (V1.8 2. / 5.1: „Szűrhető kereső, mentett szűrők”) – személyenként, a Levelek és a Játékok oldalon.
-- Csak a szűrő URL-paramétereit tárolja (engedélyezett kulcsokkal, a lib ellenőrzi); levéltartalmat nem.
CREATE TABLE IF NOT EXISTS saved_filters (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page       text NOT NULL CHECK (page IN ('levelek', 'jatekok')),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  query      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, page, name)
);
CREATE INDEX IF NOT EXISTS saved_filters_user_idx ON saved_filters(user_id, page, created_at);
