-- Creatorok fül: kontaktcsatornák (X, Instagram, Discord…), levélsablonok, megkeresés-küldés (napi limit, CC), kézi csatornák, válaszfelismerés
CREATE TABLE creator_contacts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id  uuid NOT NULL REFERENCES creators(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('x', 'instagram', 'discord', 'tiktok', 'egyeb')),
  value       text NOT NULL,                 -- felhasználónév vagy profil-link
  url         text,                          -- megnyitható profil-link (ha van)
  source      text NOT NULL DEFAULT '',      -- hol tette közzé (link) – kitalált kontaktot nem tárolunk
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX creator_contacts_uniq ON creator_contacts(creator_id, kind, lower(value));

CREATE TABLE outreach_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  goal        text CHECK (goal IN ('bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett')),
  language    text NOT NULL DEFAULT 'en',
  subject     text NOT NULL DEFAULT '',
  body        text NOT NULL DEFAULT '',
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

ALTER TABLE outreach_drafts
  ADD COLUMN channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'x', 'instagram', 'discord', 'tiktok', 'egyeb')),
  ADD COLUMN to_contact text,                -- nem e-mail csatornánál: felhasználónév / profil-link
  ADD COLUMN contact_url text,
  ADD COLUMN cc text[] NOT NULL DEFAULT '{}',
  ADD COLUMN template_id uuid REFERENCES outreach_templates(id) ON DELETE SET NULL,
  ADD COLUMN mode text NOT NULL DEFAULT 'ai' CHECK (mode IN ('ai', 'sablon', 'sablon_ai')),
  ADD COLUMN queued_at timestamptz,
  ADD COLUMN queued_by uuid REFERENCES users(id),
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN sent_manually boolean NOT NULL DEFAULT false,
  ADD COLUMN marker text,
  ADD COLUMN provider_message_id text,
  ADD COLUMN provider_thread_id text,
  ADD COLUMN last_error text,
  ADD COLUMN replied_at timestamptz,
  ADD COLUMN reply_thread_id uuid REFERENCES mail_threads(id) ON DELETE SET NULL;
ALTER TABLE outreach_drafts DROP CONSTRAINT outreach_drafts_status_check;
ALTER TABLE outreach_drafts ADD CONSTRAINT outreach_drafts_status_check CHECK (status IN
  ('piszkozat', 'jovahagyva', 'kezi_atvetel', 'sorban', 'kuldes_alatt', 'elkuldve', 'sikertelen', 'ellenorizendo', 'valaszolt', 'elvetve'));
CREATE INDEX outreach_drafts_queue_idx ON outreach_drafts(queued_at) WHERE status = 'sorban';
CREATE INDEX outreach_drafts_sent_idx ON outreach_drafts(sent_at) WHERE sent_at IS NOT NULL;
CREATE INDEX outreach_drafts_pthread_idx ON outreach_drafts(provider_thread_id) WHERE provider_thread_id IS NOT NULL;
