-- Projektkereső (Dani 2026-12-17: „legyen project kereső is (YT Reddit tiktok sidequest es meta coming soon alatt keres nekem potencialis jatekokat
-- erre egy kulon pontozasi rendszer kell)”; „Nincs kezi link mindegyiket vizsgalni”; „Webkereses megoldas kell akkor”).
-- YouTube: a hivatalos YouTube Data API-val (kulcs: YOUTUBE_API_KEY). Reddit és TikTok: az ütemezett Claude-futás webkeresővel keres; az app
-- a Reddit- és TikTok-oldalakat NEM kéri le (CLAUDE.md: nincs scraping, nincs megkerülés) – csak a kereső találatát (cím, részlet, link) tárolja.
CREATE TABLE project_leads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source       text NOT NULL CHECK (source IN ('youtube', 'reddit', 'tiktok')),
  ext_id       text NOT NULL,                      -- YouTube-videó azonosító, ill. a normalizált link
  url          text NOT NULL,
  title        text NOT NULL DEFAULT '',
  snippet      text NOT NULL DEFAULT '',           -- YouTube: a videó leírása; Reddit / TikTok: a kereső találati részlete
  channel      text NOT NULL DEFAULT '',
  published_at timestamptz,
  views        bigint,
  likes        bigint,
  comments     bigint,
  query        text NOT NULL DEFAULT '',
  found_at     timestamptz NOT NULL DEFAULT now(),
  stats_at     timestamptz,
  status       text NOT NULL DEFAULT 'uj' CHECK (status IN ('uj', 'jatek', 'nem_jatek', 'nincs_quest')),
  game_id      uuid REFERENCES games(id) ON DELETE SET NULL,
  game_name    text NOT NULL DEFAULT '',
  reason       text NOT NULL DEFAULT '',
  decided_at   timestamptz,
  UNIQUE (source, ext_id)
);
CREATE INDEX project_leads_open ON project_leads(found_at DESC) WHERE status = 'uj';
CREATE INDEX project_leads_game ON project_leads(game_id) WHERE game_id IS NOT NULL;

-- Források: alapból KI – admin kapcsolja be (a YouTube-hoz kulcs kell; a webkereséshez nem kell engedély, mert az app semmit nem kér le a Redditről / TikTokról).
INSERT INTO scout_sources (key, label, active) VALUES
  ('yt_projects', 'YouTube: új VR / Quest játék-trailerek és devlogok (hivatalos YouTube API)', false),
  ('web_projects', 'Reddit és TikTok: webkereséssel (az ütemezett Claude keres; az app a Redditről / TikTokról nem kér le semmit)', false)
ON CONFLICT (key) DO NOTHING;

-- A kizárt tételek forrása lehet a projektkereső is (pl. a videó / poszt nem említ Quest-változatot).
COMMENT ON TABLE scout_excluded IS 'Kizárt felderített tételek: source = sidequest | steam | youtube | reddit | tiktok';
