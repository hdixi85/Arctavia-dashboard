-- Mély creator-felderítés (CLAUDE.md 4. pont): a YouTube / Twitch hivatalos API-jával az app maga gyűjt jelölteket (AI és költség nélkül),
-- célhardverenként cél-darabszámmal (VR 100 / PS VR2 50 / PC 100 csatornánként), több napra elosztva a YouTube napi kvótáján belül.
-- A találatok az influencer_results táblába kerülnek (kind = 'api' keresés), így az Influencer-adatbázisban is megjelennek.
ALTER TABLE influencer_searches DROP CONSTRAINT IF EXISTS influencer_searches_kind_check;
ALTER TABLE influencer_searches ADD CONSTRAINT influencer_searches_kind_check CHECK (kind IN ('kereses', 'import', 'api'));
ALTER TABLE influencer_searches ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '{}';      -- api: { targets, queries, twitchGames, language }
ALTER TABLE influencer_searches ADD COLUMN IF NOT EXISTS quota_units int NOT NULL DEFAULT 0;     -- api: elhasznált YouTube-kvóta (egység)
CREATE INDEX IF NOT EXISTS influencer_searches_api_idx ON influencer_searches(created_at) WHERE kind = 'api' AND status = 'sorban';

-- a felderítés köztes jelöltjei (csatornánként egyszer), a végén rangsorolva kerülnek át a találatok közé
CREATE TABLE influencer_candidates (
  search_id   uuid NOT NULL REFERENCES influencer_searches(id) ON DELETE CASCADE,
  channel     text NOT NULL CHECK (channel IN ('youtube', 'twitch')),
  ext_id      text NOT NULL,                       -- YouTube csatorna-ID (UC…) / Twitch felhasználó-ID
  name        text NOT NULL DEFAULT '',
  login       text,                                -- Twitch login
  evidence    jsonb NOT NULL DEFAULT '[]',         -- [{title, url, date, query}] a célhardverhez kapcsolódó, API-ból jött tartalom
  data        jsonb,                               -- kiegészítés után: követők, nézettség, leírás stb.
  enriched_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (search_id, channel, ext_id)
);

-- YouTube-kereszthivatkozás TikTok / Instagram / X profiloknál: csak akkor „megerősített”, ha a YouTube-csatorna leírása a profilra hivatkozik
ALTER TABLE influencer_results ADD COLUMN IF NOT EXISTS yt_link jsonb;              -- { status: 'megerositett' | 'nem_megerositett' | 'nincs', channelId, url, title, subscribers, ... }
ALTER TABLE influencer_results ADD COLUMN IF NOT EXISTS yt_checked_at timestamptz;
CREATE INDEX IF NOT EXISTS influencer_results_ytx_idx ON influencer_results(channel, yt_checked_at NULLS FIRST) WHERE channel IN ('tiktok', 'instagram', 'x');
