-- Videó-átnézés, tanulás a régi videókból, heti videóötlet (V1.8 13., 14.1; Dani 2026-12-23: a videót a csapat készíti és teszi ki, a Claude a régiekből tanul)
-- Az app nem vág és nem publikál, a videófájlt nem tárolja: a Claude a megadott linkről nézi meg.

-- egy sor = egy videófájl egy platformra. A fájl linkje nem írható át: javított változat = új sor (prev_id).
CREATE TABLE marketing_videos (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('regi', 'uj')),       -- regi: már kint van (tanulás) · uj: kiposztolás előtti pontozás
  title        text NOT NULL,
  channel      text NOT NULL CHECK (channel IN ('youtube', 'instagram', 'tiktok', 'reddit', 'facebook', 'x', 'discord')),
  file_url     text NOT NULL,
  caption      text NOT NULL DEFAULT '',                            -- a (tervezett) cím és szöveg
  asset_id     uuid REFERENCES marketing_assets(id) ON DELETE SET NULL,
  post_id      uuid REFERENCES content_posts(id) ON DELETE SET NULL, -- régi videó: a kitett poszt (innen jönnek a számok)
  prev_id      uuid REFERENCES marketing_videos(id) ON DELETE SET NULL,
  idea_id      uuid,
  comments     text NOT NULL DEFAULT '',                            -- bemásolt kommentek: csak az átnézésig, utána törlődik
  status       text NOT NULL DEFAULT 'claude_nezi' CHECK (status IN ('claude_nezi', 'kesz', 'hiba')),
  error        text NOT NULL DEFAULT '',
  attempts     int NOT NULL DEFAULT 0,
  measures     jsonb,                                               -- a fájlból mért adatok
  scores       jsonb,                                               -- szempontonként {points, why}; az összeget az app számolja
  score        int CHECK (score BETWEEN 0 AND 100),
  verdict      text CHECK (verdict IN ('mehet', 'javitas', 'ne')),
  result       jsonb,
  reviewed_at  timestamptz,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  archived_at  timestamptz
);
CREATE INDEX marketing_videos_game ON marketing_videos(game_id, created_at) WHERE archived_at IS NULL;
CREATE INDEX marketing_videos_open ON marketing_videos(created_at) WHERE status = 'claude_nezi' AND archived_at IS NULL;
CREATE UNIQUE INDEX marketing_videos_post ON marketing_videos(post_id) WHERE post_id IS NOT NULL AND archived_at IS NULL;

-- heti videóötlet: mit vegyetek fel, hogyan kezdődjön, milyen hosszú legyen
CREATE TABLE marketing_video_ideas (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  week_start   date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  status       text NOT NULL DEFAULT 'claude_irja' CHECK (status IN ('claude_irja', 'uj', 'felvesszuk', 'kesz', 'elvetve')),
  request_note text NOT NULL DEFAULT '',
  error        text NOT NULL DEFAULT '',
  title        text NOT NULL DEFAULT '',
  channel      text NOT NULL DEFAULT '',
  length_s     int,
  hook         text NOT NULL DEFAULT '',
  overlay      text NOT NULL DEFAULT '',                            -- a videóra írt szöveg (a közönség nyelvén)
  shots        jsonb NOT NULL DEFAULT '[]',                         -- [{what, seconds}]
  record       text NOT NULL DEFAULT '',                            -- mit kell felvenni hozzá
  why          text NOT NULL DEFAULT '',
  based_on     uuid[] NOT NULL DEFAULT '{}',
  from_data    boolean NOT NULL DEFAULT false,                      -- az app állapítja meg: van-e elég mért régi videó
  requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX marketing_video_ideas_week ON marketing_video_ideas(game_id, week_start) WHERE status <> 'elvetve';
ALTER TABLE marketing_videos ADD CONSTRAINT marketing_videos_idea_fk FOREIGN KEY (idea_id) REFERENCES marketing_video_ideas(id) ON DELETE SET NULL;
