-- 009: olvasottság a Gmailből, meetingek (Google Naptár + Meet), szál-összefoglaló, store-linkek ellenőrzése, döntési előzmények (tanulás)

ALTER TABLE mail_messages ADD COLUMN unread boolean NOT NULL DEFAULT false;
ALTER TABLE mail_threads ADD COLUMN unread boolean NOT NULL DEFAULT false;
ALTER TABLE demo_mailbox ADD COLUMN unread boolean NOT NULL DEFAULT true;

-- szál-összefoglaló: {points[], open[], learn[], messageId, at}
ALTER TABLE mail_threads ADD COLUMN summary jsonb;
-- store-linkek ellenőrzése: {key, items[], verdict, reason, similar[], at, feedback}
ALTER TABLE mail_threads ADD COLUMN store_check jsonb;

CREATE TABLE meetings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id    uuid REFERENCES mail_threads(id) ON DELETE SET NULL,
  project_id   uuid REFERENCES projects(id) ON DELETE SET NULL,
  title        text NOT NULL,
  start_at     timestamptz NOT NULL,
  end_at       timestamptz NOT NULL,
  time_zone    text NOT NULL DEFAULT 'Europe/Budapest',
  attendees    text[] NOT NULL DEFAULT '{}',
  event_id     text,
  html_link    text,
  meet_link    text,
  brief        jsonb,
  request_key  text UNIQUE,                   -- dupla koppintás ellen
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meetings_thread_idx ON meetings(thread_id);

-- döntési előzmények: mit néztünk meg / mit utasítottunk el – ebből tanul az ajánló
CREATE TABLE game_decisions (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  outcome     text NOT NULL CHECK (outcome IN ('erdekel', 'elutasit')),
  source      text NOT NULL,                  -- asztalra | erdeklodo_valasz | futo_projekt | elvetve | nincs_valasz | visszajelzes
  thread_id   uuid REFERENCES mail_threads(id) ON DELETE SET NULL,
  project_id  uuid REFERENCES projects(id) ON DELETE SET NULL,
  features    jsonb NOT NULL DEFAULT '{}',
  note        text NOT NULL DEFAULT '',
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_decisions_at_idx ON game_decisions(at DESC);

ALTER TABLE project_events DROP CONSTRAINT IF EXISTS project_events_kind_check;
ALTER TABLE project_events ADD CONSTRAINT project_events_kind_check CHECK (kind IN (
  'letrehozva', 'jegyzet', 'allapot', 'dontes', 'level', 'teendo', 'emlekezteto', 'torolve', 'visszaallitva', 'atalakitva', 'elemzes', 'piacelemzes', 'meeting'));
