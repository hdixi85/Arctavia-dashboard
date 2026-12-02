-- 1c: Creator Network – creatorok, csatornák (platformonként külön), videóminta, mérés formátumonként, tiltólista
CREATE TABLE creators (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  norm_name     text NOT NULL,
  country       text NOT NULL DEFAULT '',
  languages     text[] NOT NULL DEFAULT '{}',
  focus         text[] NOT NULL DEFAULT '{}',       -- pl. vr, quest, pc, mobil, horror, shooter (a csatorna fő témái)
  business_email text,
  email_source  text,                               -- hol adta meg nyilvánosan (URL)
  notes         text NOT NULL DEFAULT '',
  blocked       boolean NOT NULL DEFAULT false,     -- tiltólista / leiratkozott: nem kereshető meg
  blocked_reason text NOT NULL DEFAULT '',
  origin        text NOT NULL DEFAULT 'kezi' CHECK (origin IN ('kezi', 'csv', 'youtube')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);
CREATE TABLE creator_channels (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id  uuid NOT NULL REFERENCES creators(id) ON DELETE CASCADE,
  platform    text NOT NULL CHECK (platform IN ('youtube', 'tiktok', 'instagram', 'twitch', 'egyeb')),
  handle      text NOT NULL DEFAULT '',
  url         text NOT NULL,
  norm_url    text NOT NULL UNIQUE,
  external_id text,
  followers   int,                                  -- null = nem ismert (nem nulla)
  followers_at timestamptz,
  source      text NOT NULL CHECK (source IN ('youtube_api', 'instagram_api', 'kezi', 'csv')),
  measured_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX creator_channels_ext_idx ON creator_channels(platform, external_id) WHERE external_id IS NOT NULL;
CREATE TABLE channel_videos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id  uuid NOT NULL REFERENCES creator_channels(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  title       text NOT NULL DEFAULT '',
  url         text NOT NULL,
  format      text NOT NULL CHECK (format IN ('short', 'long', 'live', 'reel', 'tiktok', 'egyeb')),
  published_at timestamptz,
  views       int,                                  -- null = nem nyilvános / nem ismert
  source      text NOT NULL,
  measured_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel_id, external_id)
);
-- mérés csatornánként és formátumonként: átlag és medián, minta mérete, időszak, jelzések
CREATE TABLE channel_stats (
  channel_id  uuid NOT NULL REFERENCES creator_channels(id) ON DELETE CASCADE,
  format      text NOT NULL,
  sample_n    int NOT NULL,
  avg_views   numeric, median_views numeric,
  period_from timestamptz, period_to timestamptz,
  flags       jsonb NOT NULL DEFAULT '{}',
  measured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, format)
);
-- megkeresések (a duplikáció-ellenőrzéshez és az „utolsó megkeresés” oszlophoz; a küldés az 1d körben)
CREATE TABLE creator_outreach (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id  uuid NOT NULL REFERENCES creators(id) ON DELETE CASCADE,
  game_id     uuid REFERENCES games(id) ON DELETE SET NULL,
  status      text NOT NULL DEFAULT 'piszkozat',
  note        text NOT NULL DEFAULT '',
  at          timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES users(id)
);
CREATE INDEX creator_outreach_idx ON creator_outreach(creator_id, at DESC);
INSERT INTO scout_sources (key, label, active) VALUES
  ('youtube_api', 'YouTube Data API (csatorna, feliratkozók, videónézettség) – API-kulcs kell', false),
  ('instagram_api', 'Instagram Business Discovery (professional fiókok) – Arctavia/XREAL Instagram-fiók kell', false),
  ('tiktok', 'TikTok – nincs kereskedelmi célra engedélyezett adat-API: kézi / CSV', false),
  ('twitch', 'Twitch – kézi / CSV (API később)', false)
ON CONFLICT (key) DO NOTHING;
