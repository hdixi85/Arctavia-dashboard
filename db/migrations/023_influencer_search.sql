-- Influencer-kereső: a megadott célhardverhez (VR / PC) és csatornákhoz a netről gyűjtött, forrással ellenőrzött, rangsorolt lista
CREATE TABLE influencer_searches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hardware     text NOT NULL CHECK (hardware IN ('vr', 'psvr', 'pc')),   -- vr = Meta Quest / PC VR; psvr = PS VR2; pc = sima PC-s játékpiac
  kind         text NOT NULL DEFAULT 'kereses' CHECK (kind IN ('kereses', 'import')),
  label        text NOT NULL DEFAULT '',
  channels     text[] NOT NULL,                 -- youtube, tiktok, instagram, x, twitch, sajto, egyeb
  language     text NOT NULL DEFAULT 'en',
  per_channel  int NOT NULL DEFAULT 30,
  refresh_known boolean NOT NULL DEFAULT false,  -- false: a korábban már megtaláltakat kihagyja (csak újak); true: őket is mutatja frissített számokkal
  status       text NOT NULL DEFAULT 'sorban' CHECK (status IN ('sorban', 'fut', 'kesz', 'hiba')),
  progress     jsonb NOT NULL DEFAULT '{}',     -- { done: [...], current, notes: {csatorna: szöveg} }
  error        text,
  demo         boolean NOT NULL DEFAULT false,
  searches     int NOT NULL DEFAULT 0,
  cost_usd     numeric(10,4) NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz
);
CREATE INDEX influencer_searches_queue_idx ON influencer_searches(created_at) WHERE status = 'sorban';

CREATE TABLE influencer_results (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  search_id          uuid NOT NULL REFERENCES influencer_searches(id) ON DELETE CASCADE,
  channel            text NOT NULL,
  name               text NOT NULL,
  url                text,                      -- profil / oldal linkje
  url_checked        boolean NOT NULL DEFAULT false,   -- forrásban szerepelt vagy hivatalos API igazolta (különben a névből képezve)
  norm_key           text NOT NULL,
  followers          bigint,                    -- null = nem ismert (nem nulla)
  followers_official boolean NOT NULL DEFAULT false,   -- hivatalos API (YouTube / Twitch) – különben forrásban talált, idézett szám
  followers_source   text,
  followers_quote    text,
  followers_at       timestamptz,
  avg_views          int,
  median_views       int,
  sample_n           int,
  views_note         text NOT NULL DEFAULT '',
  last_activity      date,
  relevance          jsonb NOT NULL DEFAULT '[]',   -- [{title, url, date}] friss, a célhardverhez kapcsolódó tartalom forrással
  contacts           jsonb NOT NULL DEFAULT '[]',   -- [{kind, value, source}] csak nyilvános, forrással
  sources            jsonb NOT NULL DEFAULT '[]',   -- [{title, url}] ahol a jelöltet találtuk
  language           text NOT NULL DEFAULT '',
  score              int,
  confidence         text NOT NULL DEFAULT 'alacsony',
  parts              jsonb NOT NULL DEFAULT '[]',
  why                text NOT NULL DEFAULT '',
  known              boolean NOT NULL DEFAULT false,  -- egy korábbi keresésben már megtaláltuk
  topics             text NOT NULL DEFAULT '',         -- témák / játékok a forrásokból
  tags               text[] NOT NULL DEFAULT '{}',     -- pl. loves (lövöldözős / akció tartalom), tipus
  prev_followers     bigint,                           -- frissítés előtti érték (változás kijelzéséhez)
  refresh_requested_at timestamptz,
  refreshed_at       timestamptz,
  refresh_note       text NOT NULL DEFAULT '',
  feed_url           text,                             -- sajtó / podcast: hírfolyam (RSS / Atom) az ingyenes frissítéshez
  creator_id         uuid REFERENCES creators(id) ON DELETE SET NULL,   -- felvéve a Creator-listába
  first_seen_at      timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (search_id, channel, norm_key)
);
CREATE INDEX influencer_results_search_idx ON influencer_results(search_id, channel, score DESC NULLS LAST);
CREATE INDEX influencer_results_refresh_idx ON influencer_results(refresh_requested_at) WHERE refresh_requested_at IS NOT NULL;

-- AI-költségvédelem: tételenkénti visszalépés (hiba után egyre ritkábban próbálja újra, 5 hiba után feladja)
CREATE TABLE ai_backoff (
  key        text PRIMARY KEY,
  fails      int NOT NULL DEFAULT 0,
  retry_at   timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
