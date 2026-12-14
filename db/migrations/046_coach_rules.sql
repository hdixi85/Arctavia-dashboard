-- 046: 5.2 beszélgetéses iteráció – „Mit változtassak?” kérések (kártyánként és a közös utasítássorból)
--      és a verziózott válaszszabályok (közös Arctavia-szabály / személyes stílus).
-- Külső AI módban a kérést a chat (Claude) dolgozza fel a /api/ingest/coach végponton; az app ellenőriz (teljes szöveg, kitalált szám, verzió).
-- Sem a kérés, sem az új tervezet nem küld levelet.

CREATE TABLE coach_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id     uuid REFERENCES mail_threads(id) ON DELETE CASCADE,     -- NULL = közös utasítássor (több kártyára)
  targets       uuid[] NOT NULL DEFAULT '{}',                           -- közös utasításnál: a kijelölt kártyák (üres = a chat választja ki a nyitottak közül)
  draft_id      uuid REFERENCES drafts(id) ON DELETE SET NULL,
  draft_version int,                                                    -- a kéréskor látott verzió (erre vonatkozik)
  user_id       uuid NOT NULL REFERENCES users(id),
  text          text NOT NULL,
  status        text NOT NULL DEFAULT 'var' CHECK (status IN ('var', 'kesz', 'hiba', 'visszavonva')),
  answer        text NOT NULL DEFAULT '',                               -- a chat rövid magyar válasza („Mit változtattam”)
  result        jsonb NOT NULL DEFAULT '[]',                            -- [{threadId, ok, version?, reason?}]
  answered_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coach_requests_open_idx ON coach_requests(created_at) WHERE status = 'var';
CREATE INDEX coach_requests_thread_idx ON coach_requests(thread_id, created_at);

CREATE TABLE reply_rules (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  text              text NOT NULL,
  scope             text NOT NULL DEFAULT '',                           -- hatókör szövegesen (pl. „első pitch”, „KICKSLAUGHT”, „magyar levelek”); üres = minden levél
  exceptions        text NOT NULL DEFAULT '',
  kind              text NOT NULL CHECK (kind IN ('vallalati', 'szemelyes')),
  owner_id          uuid REFERENCES users(id),                          -- személyes szabálynál a tulajdonos; közösnél a javasló
  status            text NOT NULL DEFAULT 'javaslat' CHECK (status IN ('javaslat', 'aktiv', 'inaktiv', 'elvetve')),
  version           int NOT NULL DEFAULT 1,
  proposed_by       text NOT NULL DEFAULT 'ai' CHECK (proposed_by IN ('ai', 'ember')),
  source_request_id uuid REFERENCES coach_requests(id) ON DELETE SET NULL,
  approved_by       uuid REFERENCES users(id),
  approved_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reply_rules_active_idx ON reply_rules(kind, status);

CREATE TABLE reply_rule_versions (
  rule_id     uuid NOT NULL REFERENCES reply_rules(id) ON DELETE CASCADE,
  version     int NOT NULL,
  text        text NOT NULL,
  scope       text NOT NULL,
  exceptions  text NOT NULL,
  status      text NOT NULL,
  changed_by  uuid REFERENCES users(id),
  changed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, version)
);

-- a tervezet-verziók forrása: ki / mi írta (AI, kézi szerkesztés, „Mit változtassak?”)
ALTER TABLE draft_versions ADD COLUMN source text NOT NULL DEFAULT '';
ALTER TABLE draft_versions ADD COLUMN coach_request_id uuid REFERENCES coach_requests(id) ON DELETE SET NULL;
ALTER TABLE draft_versions ADD COLUMN summary text NOT NULL DEFAULT '';
