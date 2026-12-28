-- A stúdió becsült mérete a talált játékoknál (Dani 2026-12-28: „ha egy studiot nezel es elemzel meg kell nezned h az adott studionak mennyi bevetele van”; a tervre: „igen mehet”).
-- studio_size: {key, name, status, games[], min, mid, max, more, sources[], at} – becslés nyilvános értékelésszámokból; NULL = még nem (vagy nem sikerült) megnézni.
ALTER TABLE games
  ADD COLUMN studio_size jsonb,
  ADD COLUMN studio_size_at timestamptz;
-- A határ: ennyi becsült összes eladás (USD) felett „túl nagy stúdió”. Kiinduló javaslat, admin állítja.
INSERT INTO app_settings (key, value) VALUES ('studio_size.limit', '{"usd": 1000000}') ON CONFLICT (key) DO NOTHING;
-- A megkeresett játék, amelynek a fejlesztője már válaszolt, eddig „felderítve” maradt, ezért sem a Kereső, sem a Játékok nem mutatta.
UPDATE games g SET stage = 'uj_megkereses', updated_at = now()
  WHERE g.stage = 'felderitve' AND g.scout_decision IS DISTINCT FROM 'nem_erdekel' AND EXISTS (SELECT 1 FROM dev_outreach d WHERE d.game_id = g.id AND d.status = 'valaszolt');
