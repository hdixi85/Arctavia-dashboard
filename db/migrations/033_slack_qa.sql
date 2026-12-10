-- 8.1–8.3 Slack QA (D2). A bot token és a signing secret CSAK a szerver környezetében (Render env) van, itt soha.
-- Az app próbaüzemben indul: amíg az admin nem engedélyezi az éles küldést, az üzenetek csak „próba” állapotba kerülnek.

ALTER TABLE users ADD COLUMN slack_user_id text UNIQUE;          -- admin rendeli hozzá (a megjelenített név nem hiteles azonosító)

ALTER TABLE qa_assignments
  ADD COLUMN slack_channel   text,
  ADD COLUMN slack_ts        text,                               -- főüzenet (a thread gyökere)
  ADD COLUMN slack_permalink text;
CREATE UNIQUE INDEX qa_assignments_slack_uq ON qa_assignments(slack_channel, slack_ts) WHERE slack_ts IS NOT NULL;

-- Kimenő üzenetek (tranzakciós outbox): feladatonként pontosan egy főüzenet (dedupe), vak újrapróbálás nem posztol újat.
CREATE TABLE slack_outbox (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('qa_main', 'qa_thread_intro', 'qa_status', 'qa_confirmation', 'qa_reminder', 'qa_note_ack', 'test')),
  assignment_id uuid REFERENCES qa_assignments(id),
  dedupe        text NOT NULL UNIQUE,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'dry_run', 'skipped', 'unknown')),
  attempts      int NOT NULL DEFAULT 0,
  next_at       timestamptz NOT NULL DEFAULT now(),
  last_error    text,
  channel       text,
  ts            text,                                            -- a kiküldött üzenet ts-e
  preview       text NOT NULL DEFAULT '',                         -- mit küld / küldött volna (kulcs soha nincs benne)
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz
);
CREATE INDEX slack_outbox_due_idx ON slack_outbox(status, next_at);

-- Bejövő események (idempotens inbox): ugyanaz az esemény kétszer nem dolgozódik fel.
CREATE TABLE slack_events (
  id           text PRIMARY KEY,                                 -- event_id (Events API) vagy interakció-azonosító
  kind         text NOT NULL,
  team_id      text,
  channel      text,
  slack_user   text,
  ts           text,
  thread_ts    text,
  payload      jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  result       text
);
CREATE INDEX slack_events_pending_idx ON slack_events(received_at) WHERE processed_at IS NULL;

-- A QA-threadbe írt szabad szöveges vélemények (adatként; a kijelölt tesztelőé és a kollégáké külön jelölve).
CREATE TABLE qa_thread_notes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES qa_assignments(id),
  slack_user    text NOT NULL,
  user_id       uuid REFERENCES users(id),
  is_tester     boolean NOT NULL,
  text          text NOT NULL,
  ts            text NOT NULL,
  edited_at     timestamptz,
  deleted_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, ts)
);

-- Értékelés-piszkozat (Slack-modalból és az appból is), feladatonként egy.
CREATE TABLE qa_report_drafts (
  assignment_id uuid PRIMARY KEY REFERENCES qa_assignments(id),
  data          jsonb NOT NULL,
  source        text NOT NULL CHECK (source IN ('slack', 'app')),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE qa_reports ADD COLUMN source text NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'slack'));
