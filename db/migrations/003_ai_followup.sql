-- 003: Anthropic-hívások naplója, projektfrissítési javaslatok, feladói szabályok (Tájékoztató),
--      utánkövetés, napi összefoglaló
ALTER TABLE drafts DROP CONSTRAINT IF EXISTS drafts_source_check;
ALTER TABLE drafts ADD CONSTRAINT drafts_source_check CHECK (source IN ('ai', 'sablon', 'kezi', 'utankovetes'));
ALTER TABLE drafts ADD COLUMN ai_fallback boolean NOT NULL DEFAULT false;     -- a demó-szabályok készítették, mert az AI nem volt elérhető
ALTER TABLE drafts ADD COLUMN guarded jsonb NOT NULL DEFAULT '[]';            -- kitalált összeg/százalék helyére tett jelölések

ALTER TABLE mail_threads ADD COLUMN followup_for_message_id uuid REFERENCES mail_messages(id) ON DELETE SET NULL;
ALTER TABLE mail_threads ADD COLUMN followup_count int NOT NULL DEFAULT 0;   -- egymás utáni utánkövetések száma (új bejövő levél nullázza)

CREATE TABLE ai_calls (
  id            bigserial PRIMARY KEY,
  at            timestamptz NOT NULL DEFAULT now(),
  provider      text NOT NULL,
  model         text NOT NULL,
  purpose       text NOT NULL,              -- triage | followup
  thread_id     uuid REFERENCES mail_threads(id) ON DELETE SET NULL,
  ok            boolean NOT NULL,
  input_tokens  int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  error         text
);
CREATE INDEX ai_calls_at_idx ON ai_calls(at DESC);

CREATE TABLE project_suggestions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  thread_id   uuid REFERENCES mail_threads(id) ON DELETE SET NULL,
  message_id  uuid REFERENCES mail_messages(id) ON DELETE SET NULL,
  changes     jsonb NOT NULL,               -- csak engedélyezett mezők: ball, next_step, next_step_owner, next_step_due, external_decider
  reason      text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'elfogadva', 'elvetve', 'elavult')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_by  uuid REFERENCES users(id),
  decided_at  timestamptz,
  UNIQUE (project_id, message_id)
);
CREATE INDEX project_suggestions_open_idx ON project_suggestions(project_id) WHERE status = 'nyitott';

CREATE TABLE sender_rules (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern    text NOT NULL UNIQUE,         -- teljes cím (nev@domain) vagy domain (@domain)
  category   text NOT NULL DEFAULT 'tajekoztato' CHECK (category IN ('tajekoztato', 'normal')),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE daily_summaries (
  day        date PRIMARY KEY,               -- budapesti nap; egy nap egyszer
  sent_at    timestamptz NOT NULL DEFAULT now(),
  data       jsonb NOT NULL
);
