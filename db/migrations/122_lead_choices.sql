-- Kiemelt lehetőségek húzása (Dani 2026-12-25): jobbra = továbbvisszük (Asztalon-projekt, NEM „Kell”), balra = elutasítás: a levél 10 percig visszavonható várakozással megy ki.
CREATE TABLE lead_choices (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id        uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id),
  choice           text NOT NULL CHECK (choice IN ('tovabb', 'elutasit')),
  -- tovabb: kesz | visszavonva; elutasit: level_keszul → varakozik → kuldes → elkuldve, vagy visszavonva / sikertelen
  status           text NOT NULL CHECK (status IN ('kesz', 'level_keszul', 'varakozik', 'kuldes', 'elkuldve', 'visszavonva', 'sikertelen')),
  project_id       uuid REFERENCES projects(id) ON DELETE SET NULL,
  project_created  boolean NOT NULL DEFAULT false,
  coach_request_id uuid REFERENCES coach_requests(id) ON DELETE SET NULL,
  draft_id         uuid REFERENCES drafts(id) ON DELETE SET NULL,
  draft_version    int,
  last_message_id  uuid,
  prev_category    text,          -- a kész elutasító tervezet önálló-küldés témája (visszavonáskor visszakapja)
  execute_at       timestamptz,
  result           text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX lead_choices_live ON lead_choices(thread_id) WHERE status NOT IN ('visszavonva', 'sikertelen');
CREATE INDEX lead_choices_open ON lead_choices(execute_at) WHERE status IN ('level_keszul', 'varakozik');
