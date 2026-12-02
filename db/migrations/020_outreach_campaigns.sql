-- 1d: creator-megkeresés piszkozat (jóváhagyás verzióhoz kötve) és Marketing Studio (kampánybrief, pilotnaptár, csatornatartalom)
CREATE TABLE outreach_drafts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id    uuid NOT NULL REFERENCES creators(id) ON DELETE CASCADE,
  game_id       uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  goal          text NOT NULL CHECK (goal IN ('bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett')),
  brand         text NOT NULL DEFAULT 'arctavia' CHECK (brand IN ('arctavia', 'xreal')),
  to_email      text,
  subject       text NOT NULL DEFAULT '',
  body          text NOT NULL DEFAULT '',
  example_url   text,
  example_title text NOT NULL DEFAULT '',
  key_note      text NOT NULL DEFAULT '',
  embargo_at    timestamptz,
  version       int NOT NULL DEFAULT 1,
  status        text NOT NULL DEFAULT 'piszkozat' CHECK (status IN ('piszkozat', 'jovahagyva', 'kezi_atvetel', 'kuldes_alatt', 'elkuldve', 'sikertelen', 'ellenorizendo', 'elvetve')),
  approved_version int,
  approved_by   uuid REFERENCES users(id),
  approved_at   timestamptz,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outreach_drafts_creator_idx ON outreach_drafts(creator_id, created_at DESC);

CREATE TABLE brand_accounts (
  brand   text NOT NULL CHECK (brand IN ('arctavia', 'xreal')),
  channel text NOT NULL CHECK (channel IN ('discord', 'reddit', 'tiktok', 'youtube', 'instagram', 'email')),
  label   text NOT NULL DEFAULT '',
  status  text NOT NULL DEFAULT 'nincs_osszekotve' CHECK (status IN ('nincs_osszekotve', 'osszekotve', 'korlatozott')),
  note    text NOT NULL DEFAULT '',
  PRIMARY KEY (brand, channel)
);
INSERT INTO brand_accounts (brand, channel, label, note) SELECT b, c, '', CASE c
    WHEN 'tiktok' THEN 'Közvetlen publikáláshoz TikTok-audit kell; addig csak privát – export és kézi feltöltés.'
    WHEN 'youtube' THEN 'Ellenőrizetlen API-projektből a feltöltés privát marad – export és kézi feltöltés, vagy audit.'
    WHEN 'instagram' THEN 'Professional fiók + Meta-alkalmazás és engedély kell – addig exportcsomag.'
    WHEN 'reddit' THEN 'Subredditenként a szabályokat kézzel ellenőrizni kell; közzététel kézzel.'
    WHEN 'discord' THEN 'Saját / engedélyezett csatorna webhookja kell.'
    ELSE 'A megkeresések az info@ címről mennek, jóváhagyás után (2. kör).' END
  FROM unnest(ARRAY['arctavia', 'xreal']) b, unnest(ARRAY['discord', 'reddit', 'tiktok', 'youtube', 'instagram', 'email']) c;

CREATE TABLE campaigns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  brand       text NOT NULL DEFAULT 'arctavia' CHECK (brand IN ('arctavia', 'xreal')),
  name        text NOT NULL,
  status      text NOT NULL DEFAULT 'tervezet' CHECK (status IN ('tervezet', 'pilot', 'lezart')),
  brief       jsonb NOT NULL DEFAULT '{}',
  calendar    jsonb NOT NULL DEFAULT '[]',
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE campaign_contents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  channel     text NOT NULL CHECK (channel IN ('discord', 'reddit', 'tiktok', 'youtube', 'instagram')),
  content     jsonb NOT NULL,
  version     int NOT NULL DEFAULT 1,
  status      text NOT NULL DEFAULT 'tervezet' CHECK (status IN ('tervezet', 'jovahagyva')),
  approved_version int,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, channel)
);
