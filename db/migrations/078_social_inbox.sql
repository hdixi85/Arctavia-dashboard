-- Social Inbox váz (V1.8 14.3; Dani 2026-12-19: „Igen oke mehet”): saját közösségi fiókok, beérkező kommentek / üzenetek,
-- a Claude prioritása és válaszjavaslata, KÉZI átadás. Az app semmilyen platformra nem küld (egyik platformhoz sincs küldési jogunk):
-- a válaszjavaslatot ember másolja ki és küldi el a platformon, majd „Elküldtem kézzel” – ez külön jelölés, nem a platform igazolja.
-- Jóváhagy: Admin és Csapattag (Dani 2026-12-19; marketinges szerep később).
-- YouTube: a saját csatorna nyilvános kommentjei a hivatalos API-val (kulccsal, csak olvasás). A YouTube API-szabályzat szerint
-- a kulccsal letöltött adat legfeljebb 30 napig tárolható → a worker 30 nap után törli (fetched_at szerint).
-- AI-feldolgozás fiókonként külön kapcsoló (ai_allowed), alapból KI: a platform szabályai szerint az admin dönti el, átadható-e a Claude-nak.
CREATE TABLE social_accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform        text NOT NULL CHECK (platform IN ('youtube', 'instagram', 'facebook', 'tiktok', 'reddit', 'discord')),
  name            text NOT NULL,
  url             text NOT NULL DEFAULT '',
  external_id     text,                                   -- YouTube: csatorna-azonosító (UC…); a többinél egyelőre nincs
  game_ids        uuid[] NOT NULL DEFAULT '{}',           -- egy közös fiók több játékhoz is tartozhat
  owner_id        uuid REFERENCES users(id),              -- felelős
  language        text NOT NULL DEFAULT 'en',
  ai_allowed      boolean NOT NULL DEFAULT false,         -- átadható-e a Claude-nak (admin dönti el a platform szabályai szerint)
  ai_allowed_note text NOT NULL DEFAULT '',
  active          boolean NOT NULL DEFAULT true,
  last_sync_at    timestamptz,
  last_sync_error text,
  sync_cursor     timestamptz,                            -- a legújabb már letöltött komment ideje
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX social_accounts_ext ON social_accounts (platform, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE social_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('komment', 'uzenet', 'emlites')),
  visibility       text NOT NULL CHECK (visibility IN ('nyilvanos', 'privat')),
  source           text NOT NULL CHECK (source IN ('youtube_api', 'kezi')),
  external_id      text,                                   -- dedup: fiók + külső azonosító
  post_title       text NOT NULL DEFAULT '',
  post_url         text NOT NULL DEFAULT '',
  permalink        text NOT NULL DEFAULT '',
  author_name      text NOT NULL DEFAULT '',
  text             text NOT NULL,
  published_at     timestamptz,
  fetched_at       timestamptz NOT NULL DEFAULT now(),
  game_id          uuid REFERENCES games(id) ON DELETE SET NULL,
  answered_on_platform boolean NOT NULL DEFAULT false,     -- a platformon már válaszoltunk (pl. a csatorna saját válasza a szálban)
  status           text NOT NULL DEFAULT 'uj' CHECK (status IN ('uj', 'valaszra_var', 'elkuldve_kezzel', 'nem_kell', 'feladat')),
  priority         text CHECK (priority IN ('surgos', 'magas', 'normal', 'alacsony', 'nincs')),
  priority_reason  text NOT NULL DEFAULT '',
  summary          text NOT NULL DEFAULT '',
  ai_pending       boolean NOT NULL DEFAULT false,         -- a Claude-ra vár (csak ai_allowed fióknál)
  ai_instruction   text NOT NULL DEFAULT '',               -- „Mit változtassak?” – ember kérése az újraíráshoz
  draft_text       text NOT NULL DEFAULT '',
  draft_version    int NOT NULL DEFAULT 0,
  draft_by_ai      boolean NOT NULL DEFAULT false,
  draft_at         timestamptz,
  status_reason    text NOT NULL DEFAULT '',
  suggested_task   text CHECK (suggested_task IN ('bug', 'uzleti')),   -- a Claude javaslata: hibajelzés / üzleti megkeresés → feladat (ember dönt)
  handled_by       uuid REFERENCES users(id),
  handled_at       timestamptz,
  task_id          uuid REFERENCES todos(id) ON DELETE SET NULL,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
);
CREATE UNIQUE INDEX social_items_ext ON social_items (account_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX social_items_status ON social_items (status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX social_items_ai ON social_items (created_at) WHERE ai_pending AND deleted_at IS NULL;

-- a Social Inboxból létrehozott feladat forrása
ALTER TABLE todos DROP CONSTRAINT IF EXISTS todos_source_check;
ALTER TABLE todos ADD CONSTRAINT todos_source_check CHECK (source IN ('kezi', 'level', 'projekt', 'versenytars', 'qa', 'chat', 'social'));
