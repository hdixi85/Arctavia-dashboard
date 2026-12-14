-- 16.1: feladat-javaslatok a levelekből (Dani, 2026-12-14: „Mehet” – jóváhagyásos mód).
-- A chat (külső AI) javasol; feladat csak akkor lesz belőle, ha Admin vagy Csapattag elfogadja. Automatikus kiosztás nincs.
CREATE TABLE task_suggestions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id   uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  message_id  uuid REFERENCES mail_messages(id) ON DELETE SET NULL,     -- a levelezés utolsó levele, amire a javaslat épül
  title       text NOT NULL,
  norm_title  text NOT NULL,
  reason      text NOT NULL DEFAULT '',
  kind        text NOT NULL DEFAULT 'feladat' CHECK (kind IN ('feladat', 'adatbekeres', 'qa', 'bug', 'fejlesztesi_javaslat', 'dontes_elokeszites')),
  priority    text NOT NULL DEFAULT 'kozepes' CHECK (priority IN ('magas', 'kozepes', 'alacsony')),
  owner_id    uuid REFERENCES users(id),
  due_on      date,                       -- csak ha a levélben szó szerint szerepel (due_quote)
  due_quote   text,
  status      text NOT NULL DEFAULT 'javaslat' CHECK (status IN ('javaslat', 'elfogadva', 'elvetve')),
  todo_id     uuid REFERENCES todos(id) ON DELETE SET NULL,
  decided_by  uuid REFERENCES users(id),
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- egy levelezésben ugyanaz a teendő csak egyszer (az elvetett sem jön vissza)
CREATE UNIQUE INDEX task_suggestions_dedupe ON task_suggestions(thread_id, norm_title);
CREATE INDEX task_suggestions_open ON task_suggestions(created_at) WHERE status = 'javaslat';
-- melyik levélig nézte át a chat a levelezést teendő szempontból (régi levelezések visszamenőleg is)
ALTER TABLE mail_threads ADD COLUMN task_checked_msg uuid;
