-- 5.3 Betanításból fokozatos önállóság – kategóriánként (alapból minden jóváhagyásos; AUTO-t csak admin kapcsol).

-- Kategóriák és állapotuk. mode: jovahagyas (alap) | auto. AUTO alatt dry_run = próbaüzem (nem küld, csak rögzíti, mit küldene).
CREATE TABLE autonomy_categories (
  key           text PRIMARY KEY CHECK (key IN ('elso_pitch', 'store_link', 'creator_rutin', 'utankovetes')),
  mode          text NOT NULL DEFAULT 'jovahagyas' CHECK (mode IN ('jovahagyas', 'auto')),
  dry_run       boolean NOT NULL DEFAULT true,
  count_from    timestamptz NOT NULL DEFAULT now(),     -- a számlálás kezdete (utolsó érdemi szabályváltozás / kézi újraindítás)
  count_reason  text NOT NULL DEFAULT 'Indulás',
  changed_by    uuid REFERENCES users(id),
  changed_at    timestamptz,
  note          text NOT NULL DEFAULT ''                -- pl. miért állt vissza jóváhagyásra
);
INSERT INTO autonomy_categories (key) VALUES ('elso_pitch'), ('store_link'), ('creator_rutin'), ('utankovetes');

-- Melyik kategóriába tartozik a tervezet (a chat adja meg; utánkövetésnél a forrásból). NULL = nincs besorolva → soha nem automatikus.
ALTER TABLE drafts ADD COLUMN auto_category text;

-- Ellenőrzött esetek (ebből számol a kapu): élő jóváhagyás, próbakör a régi leveleken, AUTO utáni szúrópróba.
CREATE TABLE autonomy_cases (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category      text NOT NULL REFERENCES autonomy_categories(key),
  source        text NOT NULL CHECK (source IN ('eles', 'proba', 'szuroproba')),
  verdict       text NOT NULL CHECK (verdict IN ('jo', 'modositott', 'rossz')),
  critical      boolean NOT NULL DEFAULT false,
  thread_id     uuid REFERENCES mail_threads(id) ON DELETE SET NULL,
  ref_id        uuid,                                   -- send_approvals.id / shadow_tests.id / auto_sends.id
  note          text NOT NULL DEFAULT '',
  decided_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, ref_id)
);
CREATE INDEX autonomy_cases_cat_idx ON autonomy_cases(category, created_at);

-- Próbakör a régi leveleken: egy korábbi bejövő levél, amire már válaszoltunk. A chat a válaszunk ismerete nélkül megírja a sajátját,
-- ember összeveti a ténylegesen elküldöttel. Levél soha nem megy ki belőle.
CREATE TABLE shadow_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id          uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  inbound_message_id uuid NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  actual_message_id  uuid NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  status             text NOT NULL DEFAULT 'var_ai' CHECK (status IN ('var_ai', 'var_ember', 'kesz', 'kihagyva')),
  category           text REFERENCES autonomy_categories(key),
  body               text NOT NULL DEFAULT '',
  summary            text NOT NULL DEFAULT '',
  lang               text NOT NULL DEFAULT 'en',
  skip_reason        text NOT NULL DEFAULT '',
  verdict            text CHECK (verdict IN ('jo', 'modositott', 'rossz')),
  critical           boolean NOT NULL DEFAULT false,
  decided_by         uuid REFERENCES users(id),
  decided_at         timestamptz,
  created_by         uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shadow_tests_open_idx ON shadow_tests(status, created_at);

-- Ellenőrző kérdéssor: a chat ír helyzeteket, ember választ; a válaszból válaszszabály lesz (az 5.2 szabálytárba).
CREATE TABLE calibration_questions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category      text NOT NULL REFERENCES autonomy_categories(key),
  question      text NOT NULL,
  options       jsonb NOT NULL,                         -- [{label, rule}]
  answer        integer,
  rule_id       uuid REFERENCES reply_rules(id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'megvalaszolva', 'kihagyva')),
  answered_by   uuid REFERENCES users(id),
  answered_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calibration_open_idx ON calibration_questions(status, category);
-- kérdéssor kérése (a chat a következő futáskor írja meg)
CREATE TABLE calibration_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category      text NOT NULL REFERENCES autonomy_categories(key),
  requested_by  uuid NOT NULL REFERENCES users(id),
  status        text NOT NULL DEFAULT 'var' CHECK (status IN ('var', 'kesz')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- AUTO módban kiküldött (vagy próbaüzemben „kiküldendő”) levelek – az „AI megválaszolta” csoport és a szúrópróba alapja.
CREATE TABLE auto_sends (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category      text NOT NULL REFERENCES autonomy_categories(key),
  draft_id      uuid NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  draft_version integer NOT NULL,
  thread_id     uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  dry_run       boolean NOT NULL,
  status        text NOT NULL CHECK (status IN ('proba', 'elkuldve', 'ellenorzes_alatt', 'sikertelen', 'elutasitva')),
  job_id        uuid,
  message       text NOT NULL DEFAULT '',
  body          text NOT NULL,
  to_addrs      text[] NOT NULL,
  sample        boolean NOT NULL DEFAULT false,         -- utólagos szúrópróbára kijelölve
  sample_verdict text CHECK (sample_verdict IN ('jo', 'hiba', 'kritikus')),
  sample_by     uuid REFERENCES users(id),
  sample_at     timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (draft_id, draft_version)
);
CREATE INDEX auto_sends_recent_idx ON auto_sends(created_at DESC);
ALTER TABLE send_approvals ADD COLUMN auto_category text;    -- nem NULL = AUTO küldés (az admin kategória-bekapcsolása alapján)
