-- Proaktív fejlesztő-megkeresés (V1.8 6. és 6.1.; Dani 2026-12-20, az állapotlista-szálon át jóváhagyva: „Legyen egy nem erdekel gomb is es akkor lekerul a listarol.
-- Nem kell tiltolistara kerulnie. Egyelore csak admin a tobbi ok.”; a „Nem érdekel” gomb mindkét helyre: megkeresés-tervezet + felderítési lista).
-- Folyamat: „Érdekel” jelölésű felderített játék → az admin „Megkeresés” gombja → a Claude megírja az első levelet (a fejlesztő nyilvános üzleti címére, forrással) →
-- az app ellenőrzi → piszkozat → az admin „Elküldöm” gombja → a worker küldi (napi limit, Márk CC). Az AI soha nem küld magától.

CREATE TABLE dev_outreach (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id             uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  status              text NOT NULL DEFAULT 'chatre_var' CHECK (status IN
    ('chatre_var', 'piszkozat', 'nincs_cim', 'sorban', 'kuldes_alatt', 'elkuldve', 'ellenorizendo', 'sikertelen', 'valaszolt', 'visszapattant', 'elvetve', 'kihagyva')),
  to_email            text,
  email_source        text NOT NULL DEFAULT '' CHECK (email_source IN ('', 'felderites', 'claude', 'kezi')),   -- honnan a cím: a felderítés igazolt kapcsolata / a Claude (forrással) / kézzel
  email_url           text,
  email_quote         text NOT NULL DEFAULT '',
  subject             text NOT NULL DEFAULT '',
  body                text NOT NULL DEFAULT '',
  cc                  text[] NOT NULL DEFAULT '{}',
  version             int NOT NULL DEFAULT 1,
  approved_version    int,
  approved_by         uuid REFERENCES users(id),
  approved_at         timestamptz,
  queued_at           timestamptz,
  queued_by           uuid REFERENCES users(id),
  marker              text,
  sent_at             timestamptz,
  provider_message_id text,
  provider_thread_id  text,
  replied_at          timestamptz,
  reply_thread_id     uuid REFERENCES mail_threads(id) ON DELETE SET NULL,
  bounced_at          timestamptz,
  bounce_note         text NOT NULL DEFAULT '',
  last_error          text,
  note                text NOT NULL DEFAULT '',
  requested_by        uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  done_at             timestamptz
);
-- játékonként egyszerre legfeljebb egy nyitott megkeresés
CREATE UNIQUE INDEX dev_outreach_open ON dev_outreach(game_id) WHERE status IN ('chatre_var', 'piszkozat', 'nincs_cim', 'sorban', 'kuldes_alatt', 'ellenorizendo', 'sikertelen');
CREATE INDEX dev_outreach_status ON dev_outreach(status, created_at);
CREATE INDEX dev_outreach_queue ON dev_outreach(queued_at) WHERE status = 'sorban';
CREATE INDEX dev_outreach_thread ON dev_outreach(provider_thread_id) WHERE provider_thread_id IS NOT NULL;

-- Kézbesíthetetlen címek (V1.8 5.: „bounce”): a visszapattant címre nem megy újabb megkeresés (fejlesztő és creator sem). Az admin levehet róla címet (pl. tévedés).
CREATE TABLE undeliverable_emails (
  email      text PRIMARY KEY,
  first_at   timestamptz NOT NULL DEFAULT now(),
  last_at    timestamptz NOT NULL DEFAULT now(),
  hits       int NOT NULL DEFAULT 1,
  source     text NOT NULL CHECK (source IN ('dev_outreach', 'outreach')),
  source_id  uuid,
  note       text NOT NULL DEFAULT '',
  cleared_at timestamptz,
  cleared_by uuid REFERENCES users(id)
);

-- creator-megkeresés: a visszapattant levél eddig „válaszolt”-nak számított (a mailer-daemon levele a szálban) – most külön állapot
ALTER TABLE outreach_drafts DROP CONSTRAINT outreach_drafts_status_check;
ALTER TABLE outreach_drafts ADD CONSTRAINT outreach_drafts_status_check CHECK (status IN
  ('piszkozat', 'jovahagyva', 'kezi_atvetel', 'sorban', 'kuldes_alatt', 'elkuldve', 'sikertelen', 'ellenorizendo', 'valaszolt', 'elvetve', 'visszapattant'));
ALTER TABLE outreach_drafts ADD COLUMN bounced_at timestamptz;
