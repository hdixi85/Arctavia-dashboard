-- 001_init: felhasználók, levelezés, tervezetek, jóváhagyás + küldés, napló, beállítások
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- Felhasználók és munkamenetek ----------
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,           -- a süti értékének SHA-256 hash-e
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

-- ---------- Beállítások (admin által szerkeszthető, env alapértékkel) ----------
CREATE TABLE app_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Projektek (a 2. fázis bővíti; itt a levelek társításához kell) ----------
CREATE TABLE projects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  partner    text,
  kind       text NOT NULL DEFAULT 'futo' CHECK (kind IN ('futo', 'asztalon')),
  keywords   text[] NOT NULL DEFAULT '{}',   -- egyszerű társítási jelek (tárgy, domain)
  partner_domains text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

-- ---------- Levelezés ----------
CREATE TABLE mail_threads (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider            text NOT NULL,
  provider_thread_id  text NOT NULL,
  subject             text NOT NULL DEFAULT '',
  participants        text[] NOT NULL DEFAULT '{}',   -- minden ismert cím a szálban (kisbetűs)
  last_message_id     uuid,                            -- mail_messages.id, a legutóbbi (bármely irányú) levél
  last_inbound_id     uuid,                            -- a legutóbbi bejövő levél
  last_message_at     timestamptz,
  category            text NOT NULL DEFAULT 'normal' CHECK (category IN ('normal', 'tajekoztato')),
  priority            text NOT NULL DEFAULT 'fontos' CHECK (priority IN ('surgos', 'fontos', 'alacsony')),
  priority_reason     text NOT NULL DEFAULT '',
  priority_overridden boolean NOT NULL DEFAULT false,
  state               text NOT NULL DEFAULT 'uj'
                      CHECK (state IN ('uj', 'valaszra_var', 'kesobbre', 'nem_igenyel', 'megvalaszolva')),
  state_overridden    boolean NOT NULL DEFAULT false,
  snooze_until        timestamptz,
  project_id          uuid REFERENCES projects(id) ON DELETE SET NULL,
  project_suggestion  uuid REFERENCES projects(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_thread_id)
);
CREATE INDEX mail_threads_state_idx ON mail_threads(state, priority);

CREATE TABLE mail_messages (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id           uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  provider_message_id text NOT NULL,
  rfc822_message_id   text,                            -- Message-ID fejléc (válasz-szálazáshoz)
  direction           text NOT NULL CHECK (direction IN ('in', 'out')),
  from_addr           text NOT NULL,
  from_name           text NOT NULL DEFAULT '',
  reply_to            text,
  to_addrs            text[] NOT NULL DEFAULT '{}',
  cc_addrs            text[] NOT NULL DEFAULT '{}',
  bcc_addrs           text[] NOT NULL DEFAULT '{}',
  subject             text NOT NULL DEFAULT '',
  body_text           text NOT NULL DEFAULT '',
  attachments         jsonb NOT NULL DEFAULT '[]',     -- [{name, size, mimeType}]
  is_automated        boolean NOT NULL DEFAULT false,  -- List-Unsubscribe / no-reply / Auto-Submitted
  sent_at             timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (thread_id, provider_message_id)
);
CREATE INDEX mail_messages_thread_idx ON mail_messages(thread_id, sent_at);

-- ---------- Választervezetek ----------
-- Egy szálhoz egy aktív tervezet (részleges egyedi index). A szerkesztés új verziót hoz létre.
CREATE TABLE drafts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id            uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  reply_to_message_id  uuid NOT NULL REFERENCES mail_messages(id),  -- erre a levélre válaszol
  status               text NOT NULL DEFAULT 'aktiv' CHECK (status IN ('aktiv', 'elavult', 'elkuldve', 'elvetve')),
  version              integer NOT NULL DEFAULT 1,
  lang                 text NOT NULL DEFAULT 'en',
  summary              text NOT NULL DEFAULT '',       -- 1–2 mondat: mit válaszolnánk
  subject              text NOT NULL DEFAULT '',
  body                 text NOT NULL DEFAULT '',
  to_addrs             text[] NOT NULL DEFAULT '{}',
  cc_addrs             text[] NOT NULL DEFAULT '{}',
  reply_all            boolean NOT NULL DEFAULT false,
  risk_flags           text[] NOT NULL DEFAULT '{}',   -- jogi, penzugyi, szerzodes, vallalas, tisztazatlan
  risk_note            text NOT NULL DEFAULT '',
  decision_deadline    date,
  source               text NOT NULL DEFAULT 'ai' CHECK (source IN ('ai', 'sablon', 'kezi')),
  edited               boolean NOT NULL DEFAULT false, -- volt-e kézi szerkesztés
  ready_at             timestamptz NOT NULL DEFAULT now(), -- ekkor került a jóváhagyási sorba
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX drafts_one_active_per_thread ON drafts(thread_id) WHERE status = 'aktiv';

CREATE TABLE draft_versions (
  draft_id    uuid NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  body        text NOT NULL,
  to_addrs    text[] NOT NULL,
  cc_addrs    text[] NOT NULL,
  reply_all   boolean NOT NULL,
  edited_by   uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (draft_id, version)
);

-- ---------- Jóváhagyás és küldés ----------
CREATE TABLE send_batches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by  uuid NOT NULL REFERENCES users(id),
  batch_key   text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- A jóváhagyás a tervezet verziójához, a tényleges címzettekhez és a szál aktuális állapotához kötött.
CREATE TABLE send_approvals (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id                uuid NOT NULL REFERENCES drafts(id),
  draft_version           integer NOT NULL,
  thread_id               uuid NOT NULL REFERENCES mail_threads(id),
  thread_last_message_id  uuid NOT NULL,
  from_addr               text NOT NULL,
  to_addrs                text[] NOT NULL,
  cc_addrs                text[] NOT NULL,
  bcc_addrs               text[] NOT NULL,
  subject                 text NOT NULL,
  body_sha256             text NOT NULL,
  approved_by             uuid NOT NULL REFERENCES users(id),
  approved_at             timestamptz NOT NULL DEFAULT now(),
  idempotency_key         text NOT NULL UNIQUE,
  batch_id                uuid REFERENCES send_batches(id),
  draft_edited            boolean NOT NULL,        -- mérőszám: kézi szerkesztés nélkül hagyták-e jóvá
  queue_seconds           integer NOT NULL,        -- mérőszám: mennyi ideig állt a jóváhagyási sorban
  UNIQUE (draft_id, draft_version)        -- egy verziót csak egyszer lehet jóváhagyni
);

CREATE TABLE send_jobs (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  approval_id          uuid NOT NULL UNIQUE REFERENCES send_approvals(id),
  marker               text NOT NULL UNIQUE,  -- egyedi azonosító a levélfejlécben, visszaellenőrzéshez
  status               text NOT NULL DEFAULT 'sorban'
                       CHECK (status IN ('sorban', 'kuldes_alatt', 'elkuldve', 'sikertelen', 'ellenorzes_alatt')),
  provider_message_id  text,
  attempts             integer NOT NULL DEFAULT 0,
  last_error           text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- ---------- Tevékenységnapló ----------
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     uuid REFERENCES users(id),
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text,
  details     jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_log_entity_idx ON audit_log(entity_type, entity_id);

-- ---------- Demó levelezőszolgáltató (szimulált postafiók és elküldött elemek) ----------
CREATE TABLE demo_mailbox (
  provider_message_id text PRIMARY KEY,
  provider_thread_id  text NOT NULL,
  direction           text NOT NULL CHECK (direction IN ('in', 'out')),
  from_addr           text NOT NULL,
  from_name           text NOT NULL DEFAULT '',
  reply_to            text,
  to_addrs            text[] NOT NULL DEFAULT '{}',
  cc_addrs            text[] NOT NULL DEFAULT '{}',
  bcc_addrs           text[] NOT NULL DEFAULT '{}',
  subject             text NOT NULL,
  body_text           text NOT NULL,
  attachments         jsonb NOT NULL DEFAULT '[]',
  headers             jsonb NOT NULL DEFAULT '{}',
  sent_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX demo_mailbox_thread_idx ON demo_mailbox(provider_thread_id);
