-- 015: PDF pitch deckek szövege (csatolmányból), napi összefoglaló Márknak és az info@ címre (csak jóváhagyás után megy ki)
CREATE TABLE attachment_texts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id  uuid NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  name        text NOT NULL,
  pages       int,
  text        text NOT NULL DEFAULT '',
  status      text NOT NULL CHECK (status IN ('kesz', 'hiba', 'kihagyva')),
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, name)
);

CREATE TABLE team_digests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day         date NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  recipients  text[] NOT NULL,
  items       jsonb NOT NULL DEFAULT '[]',
  since       timestamptz NOT NULL,
  edited      boolean NOT NULL DEFAULT false,
  provider_thread_id text,
  status      text NOT NULL DEFAULT 'tervezet' CHECK (status IN ('tervezet', 'elkuldve')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  sent_by     uuid REFERENCES users(id)
);
CREATE INDEX team_digests_day_idx ON team_digests(day DESC);
