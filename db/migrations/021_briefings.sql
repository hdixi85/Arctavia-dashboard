-- „Van új?” összefoglaló (gombnyomásra): szálanként az erősebb modell értékelése és válasza; ugyanarra a levélre nem fut újra
CREATE TABLE briefings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  headline    text NOT NULL DEFAULT '',
  thread_ids  uuid[] NOT NULL DEFAULT '{}'
);
CREATE TABLE briefing_items (
  thread_id       uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  last_message_id uuid NOT NULL,
  data            jsonb NOT NULL,
  draft_id        uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, last_message_id)
);
