-- 010: spam-ellenőrzés – a Gmail Spam mappájában „véletlenül” landolt, valószínűleg fontos levelek

CREATE TABLE spam_candidates (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider           text NOT NULL,
  provider_thread_id text NOT NULL,
  from_addr          text NOT NULL,
  from_name          text NOT NULL DEFAULT '',
  subject            text NOT NULL DEFAULT '',
  snippet            text NOT NULL DEFAULT '',
  sent_at            timestamptz,
  legit              boolean NOT NULL,             -- az ellenőrzés szerint valószínűleg nem spam
  reason             text NOT NULL DEFAULT '',
  status             text NOT NULL DEFAULT 'uj' CHECK (status IN ('uj', 'kimentve', 'spam')),
  decided_by         uuid REFERENCES users(id),
  decided_at         timestamptz,
  found_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_thread_id)
);
CREATE INDEX spam_candidates_open_idx ON spam_candidates(found_at DESC) WHERE status = 'uj' AND legit;

ALTER TABLE demo_mailbox ADD COLUMN spam boolean NOT NULL DEFAULT false;
