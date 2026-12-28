-- Heti csomag: a stúdió minden saját játéka a listában (Dani 2026-12-28: „Tedd ki az osszes jatekunkat oda ami a studionknak van es en indithatom el a marketingjuket”; a címek listája tőle, ugyanaznap).
-- started_at = NULL: csak a listában van, a Claude nem dolgozik rajta és a Játékfigyelőbe sem kerül, amíg admin el nem indítja. Magától semmi nem indul.
ALTER TABLE marketing_profiles ADD COLUMN started_at timestamptz DEFAULT now();
ALTER TABLE marketing_profiles ADD COLUMN sort int NOT NULL DEFAULT 100;
UPDATE marketing_profiles SET started_at = created_at;
-- a worker egyszer felveszi őket a bolti oldalukról (Steam: hivatalos; Quest: a vrdb.app másolata). Az azonosítók ellenőrizve 2026-12-28: fejlesztő vagy kiadó XREAL Games / Arctavia Interactive.
-- pitch: az adatlap levélből is létrejöhetett.
INSERT INTO app_settings (key, value) VALUES ('marketing.studio', '{"apps": [
  {"name": "Zero Caliber 2 Remastered", "steam": 2719740, "platforms": ["PC VR", "PS VR"], "sort": 1},
  {"name": "Zero Caliber 2", "quest": "6072194326150034", "platforms": ["Quest"], "sort": 2},
  {"name": "Zero Caliber VR", "steam": 877200, "platforms": ["PC VR"], "sort": 3},
  {"name": "Zero Caliber: Reloaded", "quest": "3591949650852844", "platforms": ["Quest", "PS VR"], "sort": 3},
  {"name": "Gambit!", "steam": 1736120, "quest": "3580009512106870", "platforms": ["Quest", "PC VR"], "sort": 3},
  {"name": "A-Tech Cybernetic VR", "steam": 578210, "platforms": ["PC VR", "PS VR"], "sort": 3},
  {"name": "Zero Caliber: Shooting Range", "quest": "28977152765262966", "platforms": ["Quest"], "sort": 3},
  {"name": "COVR", "steam": 4541330, "quest": "26564910626481959", "platforms": ["Quest", "PC VR"], "sort": 5},
  {"name": "Zero Caliber: Frostbite", "quest": "34514476308197715", "platforms": ["Quest"], "sort": 5},
  {"name": "Battle Chicks", "quest": "8056825784439685", "platforms": ["Quest"], "sort": 5, "pitch": true}]}') ON CONFLICT (key) DO NOTHING;
