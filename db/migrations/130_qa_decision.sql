-- Dani 2026-12-28 („Igen, építsd meg a négy gombot és a leveleket”): a kész teszt után ember dönt, mi legyen a fejlesztővel.
-- javitas: hibák + javított build kérése · nem_folytatjuk · folytatjuk · ujrateszt (levél nélkül). A levelet a Claude írja a „Mit változtassak?” útján
-- (coach_requests), ezért kézinek számít: magától soha nem megy ki.
CREATE TABLE qa_decisions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id      uuid NOT NULL UNIQUE REFERENCES qa_assignments(id) ON DELETE CASCADE,
  choice             text NOT NULL CHECK (choice IN ('javitas', 'nem_folytatjuk', 'folytatjuk', 'ujrateszt')),
  note               text NOT NULL DEFAULT '',
  user_id            uuid REFERENCES users(id),
  thread_id          uuid REFERENCES mail_threads(id) ON DELETE SET NULL,      -- a fejlesztő levelezése, ahová a levél készül (NULL: nem készül levél)
  coach_request_id   uuid REFERENCES coach_requests(id) ON DELETE SET NULL,
  inbound_message_id uuid REFERENCES mail_messages(id) ON DELETE SET NULL,     -- a levelezés utolsó bejövő levele a döntéskor (új levélnél már a rendes feldolgozás ír)
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qa_decisions_thread_idx ON qa_decisions(thread_id) WHERE thread_id IS NOT NULL;
