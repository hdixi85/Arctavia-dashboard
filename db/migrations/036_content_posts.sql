-- Leírás 14.1 – kiment tartalmak (posztnapló) és teljesítményük; havi elemzés (15. + 14.) a chat szövegével.
-- Nem elérhető szám = null, nem nulla. A platformok hivatalos API-ján kívül semmi (nincs scraping).

CREATE TABLE content_posts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform         text NOT NULL CHECK (platform IN ('youtube', 'tiktok', 'instagram', 'facebook', 'reddit', 'x', 'discord', 'egyeb')),
  url              text NOT NULL,                   -- normalizált link (követőkódok nélkül)
  external_id      text,                            -- a linkből kiolvasott poszt-azonosító (ha van)
  api_id           text,                            -- a platform API-jának azonosítója, ha más, mint a linkbeli (pl. Instagram média-id)
  game_id          uuid REFERENCES games(id) ON DELETE SET NULL,
  title            text,
  format           text,                            -- pl. short / long / live / reel / post
  published_at     timestamptz,                     -- tényleges megjelenés (platformtól vagy kézzel)
  published_source text,                            -- honnan tudjuk: kezi / youtube_api / meta_api / discord_api / x_api
  source           text NOT NULL DEFAULT 'kezi' CHECK (source IN ('kezi', 'youtube_csatorna')),
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  last_fetch_at    timestamptz,
  last_fetch_error text
);
CREATE UNIQUE INDEX content_posts_ext ON content_posts(platform, external_id) WHERE external_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX content_posts_url ON content_posts(url) WHERE deleted_at IS NULL;
CREATE INDEX content_posts_game ON content_posts(game_id, published_at) WHERE deleted_at IS NULL;

-- mérések: automatikusan naponta egy (platform API), kézzel bármikor
CREATE TABLE content_metrics (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id      uuid NOT NULL REFERENCES content_posts(id) ON DELETE CASCADE,
  measured_at  timestamptz NOT NULL DEFAULT now(),
  measured_on  date NOT NULL,                       -- Budapest szerinti nap (automatikusnál naponta legfeljebb egy)
  views        bigint,
  likes        bigint,
  comments     bigint,
  shares       bigint,
  saves        bigint,
  reach        bigint,
  source       text NOT NULL CHECK (source IN ('kezi', 'youtube_api', 'meta_api', 'discord_api', 'x_api')),
  entered_by   uuid REFERENCES users(id),
  note         text
);
CREATE UNIQUE INDEX content_metrics_auto_daily ON content_metrics(post_id, measured_on, source) WHERE source <> 'kezi';
CREATE INDEX content_metrics_post ON content_metrics(post_id, measured_at);

-- havi elemzés: az app kiszámolja a tényeket (facts), a chat megírja a szöveget, az app ellenőrzi a számokat
CREATE TABLE monthly_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month         date NOT NULL,                      -- a hónap első napja
  kind          text NOT NULL CHECK (kind IN ('demo', 'havi')),
  status        text NOT NULL DEFAULT 'chatre_var' CHECK (status IN ('chatre_var', 'kesz', 'elvetve')),
  facts         jsonb NOT NULL,
  result        jsonb,
  requested_by  uuid REFERENCES users(id),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  last_error    text
);
CREATE UNIQUE INDEX monthly_reports_havi ON monthly_reports(month) WHERE kind = 'havi';
CREATE INDEX monthly_reports_status ON monthly_reports(status, requested_at);
