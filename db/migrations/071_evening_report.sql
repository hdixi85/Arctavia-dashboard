-- Esti napi agent-jelentés (Dani 2026-12-14: 44A „este”; 2026-12-17: „mehet” – H–P 18:30, Ma oldal + értesítés).
-- Egy budapesti munkanap egyszer; a jelentés a készítéskor rögzített állapot (reggel is visszanézhető). AI nem kell hozzá, levelet nem küld.
CREATE TABLE IF NOT EXISTS evening_reports (
  day        date PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  headline   text NOT NULL,
  data       jsonb NOT NULL
);
