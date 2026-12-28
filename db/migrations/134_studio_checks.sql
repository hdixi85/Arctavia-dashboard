-- Hivatalos cégadatok a stúdiókról (Dani 2026-12-28: „Ilyenkor a neten nezz utana a hivatalos cegadatoknak”; a tervre: „Igen”).
-- Stúdiónként egy sor (key = games.studio_size->>'key'). A Claude keres a neten, az app csak a forrásoldalon szó szerint megtalált idézetet veszi fel.
-- facts: {company, country, founded, headcount: {text, url, quote} | null, revenue: {...} | null}. Hiányzó adat = „nem található”, soha nem nulla.
CREATE TABLE studio_checks (
  key text PRIMARY KEY CHECK (key <> ''),
  name text NOT NULL,
  legal_name text NOT NULL DEFAULT '',
  facts jsonb NOT NULL DEFAULT '{}',
  -- csak éves beszámolóból / cégjegyzékből: ez dönt a „Túl nagy stúdió” listáról a becslés helyett
  official_revenue_usd numeric CHECK (official_revenue_usd > 0),
  official_year int,
  checked_at timestamptz NOT NULL DEFAULT now()
);
