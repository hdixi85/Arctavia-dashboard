-- Leiratkozási lista (opt-out): akik kérték, hogy ne keressük őket.
-- pattern: teljes e-mail-cím (pl. anna@studio.com) vagy egész domain (@studio.com).
-- status: javaslat (a bejövő levélben felismert kérés, emberi jóváhagyásra vár) | aktiv | elvetve | visszavonva
CREATE TABLE contact_optouts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern     text NOT NULL CHECK (pattern ~ '^([^@\s]+)?@[^@\s]+\.[^@\s]+$'),
  status      text NOT NULL CHECK (status IN ('javaslat', 'aktiv', 'elvetve', 'visszavonva')),
  source      text NOT NULL CHECK (source IN ('kezi', 'valasz')),
  note        text NOT NULL DEFAULT '',
  excerpt     text NOT NULL DEFAULT '',
  thread_id   uuid REFERENCES mail_threads(id) ON DELETE SET NULL,
  message_id  uuid REFERENCES mail_messages(id) ON DELETE SET NULL,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_by  uuid REFERENCES users(id),
  decided_at  timestamptz
);
-- egy címre egyszerre legfeljebb egy élő (javasolt vagy aktív) bejegyzés
CREATE UNIQUE INDEX contact_optouts_live ON contact_optouts(pattern) WHERE status IN ('javaslat', 'aktiv');
-- ugyanabból a levélből csak egyszer lesz javaslat (elvetés után sem jön újra)
CREATE UNIQUE INDEX contact_optouts_message ON contact_optouts(message_id) WHERE message_id IS NOT NULL;
CREATE INDEX contact_optouts_thread ON contact_optouts(thread_id);

-- válasz küldése leiratkozott címzettnek: csak tudatos, rögzített megerősítéssel
ALTER TABLE send_approvals ADD COLUMN optout_ack text[] NOT NULL DEFAULT '{}';
