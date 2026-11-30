-- 002_projects: futó projektek, Asztalon, döntések, teendők, emlékeztetők, értesítések, pénzügyi elemzés

ALTER TABLE projects
  ADD COLUMN status            text NOT NULL DEFAULT 'aktiv' CHECK (status IN ('aktiv', 'lezart', 'archivalt', 'elvetett')),
  ADD COLUMN phase             text NOT NULL DEFAULT '',
  ADD COLUMN priority          text NOT NULL DEFAULT 'fontos' CHECK (priority IN ('surgos', 'fontos', 'alacsony')),
  ADD COLUMN internal_owner    text NOT NULL DEFAULT '',
  ADD COLUMN external_decider  text NOT NULL DEFAULT '',
  ADD COLUMN ball              text NOT NULL DEFAULT 'nalunk' CHECK (ball IN ('nalunk', 'naluk', 'kulso')),
  ADD COLUMN next_step         text NOT NULL DEFAULT '',
  ADD COLUMN next_step_owner   text NOT NULL DEFAULT '',
  ADD COLUMN next_step_due     date,
  ADD COLUMN last_activity_at  timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN description       text NOT NULL DEFAULT '',
  -- Asztalon (új lehetőség) mezők
  ADD COLUMN manual_rank       integer,
  ADD COLUMN genre             text NOT NULL DEFAULT '',
  ADD COLUMN platforms         text[] NOT NULL DEFAULT '{}',
  ADD COLUMN business_model    text NOT NULL DEFAULT 'premium' CHECK (business_model IN ('premium', 'f2p')),
  ADD COLUMN arctavia_role     text NOT NULL DEFAULT '',
  ADD COLUMN strategic_fit     integer CHECK (strategic_fit BETWEEN 1 AND 5),
  ADD COLUMN deal_probability  integer CHECK (deal_probability BETWEEN 0 AND 100),
  ADD COLUMN market_evidence   text NOT NULL DEFAULT 'nincs' CHECK (market_evidence IN ('nincs', 'gyenge', 'kozepes', 'eros')),
  ADD COLUMN converted_at      timestamptz,
  ADD COLUMN created_by        uuid REFERENCES users(id),
  ADD COLUMN updated_at        timestamptz NOT NULL DEFAULT now();

-- Egy projekthez több nyitott döntés tartozhat, külön felelőssel és határidővel
CREATE TABLE project_decisions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title        text NOT NULL,
  side         text NOT NULL DEFAULT 'nalunk' CHECK (side IN ('nalunk', 'naluk', 'kulso')),
  decider      text NOT NULL DEFAULT '',          -- kinek a döntésére várunk
  owner        text NOT NULL DEFAULT '',          -- belső felelős
  due          date,
  status       text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'eldontve', 'elvetve')),
  outcome      text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz
);
CREATE INDEX project_decisions_open_idx ON project_decisions(project_id) WHERE status = 'nyitott';

-- Idővonal: jegyzetek, állapotváltozások, döntések, levelek, kuka
CREATE TABLE project_events (
  id          bigserial PRIMARY KEY,
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     uuid REFERENCES users(id),
  kind        text NOT NULL CHECK (kind IN ('letrehozva', 'jegyzet', 'allapot', 'dontes', 'level', 'teendo', 'emlekezteto', 'torolve', 'visszaallitva', 'atalakitva', 'elemzes')),
  substantive boolean NOT NULL DEFAULT true,     -- érdemi aktivitásnak számít-e
  text        text NOT NULL DEFAULT '',
  data        jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX project_events_project_idx ON project_events(project_id, at DESC);

CREATE TABLE todos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid REFERENCES projects(id) ON DELETE CASCADE,
  title       text NOT NULL,
  owner       text NOT NULL DEFAULT '',
  due_at      timestamptz,
  done_at     timestamptz,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX todos_open_idx ON todos(due_at) WHERE done_at IS NULL AND deleted_at IS NULL;

-- Emlékeztetők: szerveroldali ütemezéssel (worker), egyszeri vagy ismétlődő
CREATE TABLE reminders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type    text NOT NULL CHECK (target_type IN ('project', 'todo')),
  target_id      uuid NOT NULL,
  title          text NOT NULL,
  next_at        timestamptz NOT NULL,
  recurrence     text NOT NULL DEFAULT 'egyszeri' CHECK (recurrence IN ('egyszeri', 'naponta', 'munkanaponta', 'hetente', 'havonta')),
  status         text NOT NULL DEFAULT 'aktiv' CHECK (status IN ('aktiv', 'lefutott', 'torolve')),
  last_fired_at  timestamptz,
  fire_count     integer NOT NULL DEFAULT 0,
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reminders_due_idx ON reminders(next_at) WHERE status = 'aktiv';

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reminder_id uuid REFERENCES reminders(id) ON DELETE SET NULL,
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  url         text NOT NULL DEFAULT '/',
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);

CREATE TABLE push_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    text NOT NULL UNIQUE,
  p256dh      text NOT NULL,
  auth        text NOT NULL,
  user_agent  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_error  text
);

-- Pénzügyi elemzés verziói: minden mentés új verzió; az eredmény determinisztikus kódból számolódik
CREATE TABLE finance_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  inputs      jsonb NOT NULL,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, version)
);

-- levélszál ↔ projekt kapcsolás időrendhez
ALTER TABLE mail_threads ADD COLUMN linked_at timestamptz;
