-- Heti csomag: a stúdió minden saját játéka a listában (Dani 2026-12-28: „Tedd ki az osszes jatekunkat oda ami a studionknak van es en indithatom el a marketingjuket”).
-- started_at = NULL: csak a listában van, a Claude nem dolgozik rajta és a Játékfigyelőbe sem kerül, amíg admin el nem indítja. Magától semmi nem indul.
ALTER TABLE marketing_profiles ADD COLUMN started_at timestamptz DEFAULT now();
ALTER TABLE marketing_profiles ADD COLUMN sort int NOT NULL DEFAULT 100;
UPDATE marketing_profiles SET started_at = created_at;
-- a worker egyszer felveszi őket a hivatalos Steam-oldalról (a Steam szerint fejlesztő és kiadó: XREAL Games, ellenőrizve 2026-12-28); a COVR a 114-esből már megvan
INSERT INTO app_settings (key, value) VALUES ('marketing.studio', '{"apps": [{"id": 2719740, "name": "Zero Caliber 2 Remastered", "sort": 1}, {"id": 877200, "name": "Zero Caliber VR"},
  {"id": 578210, "name": "A-Tech Cybernetic VR"}, {"id": 1736120, "name": "Gambit!"}]}') ON CONFLICT (key) DO NOTHING;
