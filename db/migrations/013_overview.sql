-- 013: Áttekintés – játékmegkeresés jelölése, levelezés törlése az appból (a postafiókban marad), továbbítás Márknak
ALTER TABLE mail_threads ADD COLUMN is_pitch boolean NOT NULL DEFAULT false;
ALTER TABLE mail_threads ADD COLUMN hidden_at timestamptz;          -- „Törlés innen”: az appban nem látszik, a Gmailben megmarad
ALTER TABLE mail_threads ADD COLUMN first_seen_at timestamptz NOT NULL DEFAULT now();
UPDATE mail_threads SET first_seen_at = coalesce((SELECT min(sent_at) FROM mail_messages m WHERE m.thread_id = mail_threads.id), created_at);
CREATE INDEX mail_threads_hidden_idx ON mail_threads(hidden_at) WHERE hidden_at IS NOT NULL;
