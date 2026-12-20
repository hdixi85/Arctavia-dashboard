-- Megjelent VR- és Early Access-játékok figyelése + kiadó-ellenőrzés (Dani 2026-12-19 / 12-20; V1.8 7.: „Közelgő megjelenések, Early Access, új megjelent játékok”).
-- Dani döntései (2026-12-20): „nagyon kicsi” kiadó = legfeljebb 3 Steam-játék; „nagyon friss” = az első játéka legfeljebb 90 napja jelent meg;
-- a játék lehet csak Steamen, csak Questen, vagy mindkettőn. Levelet nem ír, senkit nem keres meg, feladatot nem hoz létre.

-- 1) A figyelés eredménye a játékon: 'megjelent' (az elmúlt 90 napban jelent meg) vagy 'early_access' (most Early Accessben van); a megjelenés napja (ha ismert).
ALTER TABLE games
  ADD COLUMN release_watch text CHECK (release_watch IN ('megjelent', 'early_access')),
  ADD COLUMN release_watch_on date,
  ADD COLUMN release_watch_ea boolean NOT NULL DEFAULT false,   -- a bolt szerint Early Access (a szűrő ezt nézi; a 90 nap a release_watch_on-ból)
  ADD COLUMN release_watch_at timestamptz,
  -- kiadó-ellenőrzés (az app a Steam nyilvános keresőjéből; jelzés, nem ítélet): {flags, likelyNone, publisher, steamCount, capped, firstRelease, sourceUrl, note, at}
  ADD COLUMN publisher_check jsonb,
  ADD COLUMN publisher_checked_at timestamptz;
CREATE INDEX games_release_watch ON games(release_watch_at DESC) WHERE release_watch IS NOT NULL;

-- 2) Kiadónként egyszer (30 naponta újra): hány játéka van a Steamen (a Steam kiadó-keresője szerint) és mikor jelent meg az első.
CREATE TABLE steam_publisher_stats (
  norm          text PRIMARY KEY,               -- a kiadó neve normalizálva (kisbetű, írásjelek nélkül)
  name          text NOT NULL,
  steam_count   int,                            -- NULL = a lekérés nem sikerült
  capped        boolean NOT NULL DEFAULT false, -- legalább ennyi (a kereső első 50 találata)
  first_release date,                           -- a legkorábbi megjelenés a megnézett játékai közül
  first_complete boolean NOT NULL DEFAULT false,-- minden játékát megnéztük (különben: legalább ilyen régi)
  source_url    text NOT NULL DEFAULT '',
  checked_at    timestamptz NOT NULL DEFAULT now()
);

-- 3) Már megnézett bolti tételek (hogy a bolti adatot ne kérjük le újra feleslegesen): 'regi' = 90 napnál régebben jelent meg és nem Early Access;
--    'hamarosan' / 'ismeretlen' = később újra megnézzük (7 nap után).
CREATE TABLE release_watch_seen (
  source  text NOT NULL,          -- 'steam'
  ext_id  text NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('regi', 'hamarosan', 'ismeretlen')),
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, ext_id)
);

-- 4) Források – alapból KI, admin kapcsolja be. A Meta Quest-adat a SideQuest adatszolgáltatásából jön → ahhoz engedély-megjegyzés kell (mint a többi SideQuest-forrásnál).
INSERT INTO scout_sources (key, label, active) VALUES
  ('steam_released', 'Steam: az elmúlt 90 napban megjelent és az Early Access VR-játékok (Quest-változat nem kell)', false),
  ('quest_released', 'Meta Quest: az elmúlt 90 napban megjelent és az Early Access játékok (a SideQuest adatszolgáltatásából)', false)
ON CONFLICT (key) DO NOTHING;
