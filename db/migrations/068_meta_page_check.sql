-- A Meta Quest bolti oldal napi ellenőrzése (Dani 2026-12-17: „Igen, építsd”). A felderített Quest-játékok Meta-oldaláról: állapot (előrendelhető / kapható /
-- még nem kapható), ár, eszközök, kategória, kiadó, készítő – böngésző nélkül, a lap szabványos adatblokkjából. A megjelenési dátum nincs benne → a kártyán a
-- SideQuest dátuma „SideQuest szerint” jelöléssel. Alapból KI: admin kapcsolja be, és beírja, kitől / mikor kapta az engedélyt; 401 / 403 / 429-nél magától leáll.
ALTER TABLE games ADD COLUMN meta_check jsonb, ADD COLUMN meta_checked_at timestamptz;
INSERT INTO scout_sources (key, label, active) VALUES
  ('meta_pages', 'Meta Quest: a felderített játékok Meta-oldalának napi ellenőrzése (állapot, ár, kiadó)', false)
ON CONFLICT (key) DO NOTHING;
