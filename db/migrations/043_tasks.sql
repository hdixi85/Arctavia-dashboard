-- 16.1 Központi feladatkezelő: a meglévő projekt-teendők (todos) bővítése közös feladat-adatmodellé.
-- A régi mezők (title, owner szöveg, due_at, done_at) megmaradnak; a done_at a „kész” státusszal együtt mozog.
ALTER TABLE todos ADD COLUMN IF NOT EXISTS reason        text NOT NULL DEFAULT '';
ALTER TABLE todos ADD COLUMN IF NOT EXISTS kind          text NOT NULL DEFAULT 'feladat'
  CHECK (kind IN ('feladat', 'adatbekeres', 'qa', 'bug', 'fejlesztesi_javaslat', 'dontes_elokeszites'));
ALTER TABLE todos ADD COLUMN IF NOT EXISTS source        text NOT NULL DEFAULT 'kezi'
  CHECK (source IN ('kezi', 'level', 'projekt', 'versenytars', 'qa', 'chat'));
ALTER TABLE todos ADD COLUMN IF NOT EXISTS source_ref    text;
ALTER TABLE todos ADD COLUMN IF NOT EXISTS owner_id      uuid REFERENCES users(id);
ALTER TABLE todos ADD COLUMN IF NOT EXISTS priority      text NOT NULL DEFAULT 'kozepes' CHECK (priority IN ('magas', 'kozepes', 'alacsony'));
ALTER TABLE todos ADD COLUMN IF NOT EXISTS status        text NOT NULL DEFAULT 'uj'
  CHECK (status IN ('uj', 'folyamatban', 'review', 'blokkolt', 'kesz', 'elutasitott'));
ALTER TABLE todos ADD COLUMN IF NOT EXISTS blocked_reason text;
ALTER TABLE todos ADD COLUMN IF NOT EXISTS depends_on    uuid REFERENCES todos(id) ON DELETE SET NULL;
ALTER TABLE todos ADD COLUMN IF NOT EXISTS est_hours     numeric(6,2) CHECK (est_hours IS NULL OR est_hours >= 0);
ALTER TABLE todos ADD COLUMN IF NOT EXISTS actual_hours  numeric(6,2) CHECK (actual_hours IS NULL OR actual_hours >= 0);
ALTER TABLE todos ADD COLUMN IF NOT EXISTS updated_at    timestamptz NOT NULL DEFAULT now();

-- a meglévő kész teendők státusza
UPDATE todos SET status = 'kesz' WHERE done_at IS NOT NULL AND status = 'uj';
-- a szabad szöveges felelős a felhasználóhoz kötve, ha egyértelmű (név vagy e-mail pontosan egyezik)
UPDATE todos t SET owner_id = u.id FROM users u
  WHERE t.owner_id IS NULL AND t.owner <> '' AND u.active AND u.role IN ('admin', 'csapattag') AND (lower(u.name) = lower(t.owner) OR lower(u.email) = lower(t.owner))
    AND (SELECT count(*) FROM users u2 WHERE u2.active AND u2.role IN ('admin', 'csapattag') AND (lower(u2.name) = lower(t.owner) OR lower(u2.email) = lower(t.owner))) = 1;

CREATE INDEX IF NOT EXISTS todos_owner_idx ON todos(owner_id) WHERE deleted_at IS NULL AND status NOT IN ('kesz', 'elutasitott');
CREATE INDEX IF NOT EXISTS todos_status_idx ON todos(status) WHERE deleted_at IS NULL;

-- eseménynapló (csak hozzáírás)
CREATE TABLE IF NOT EXISTS todo_events (
  id         bigserial PRIMARY KEY,
  todo_id    uuid NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES users(id),
  kind       text NOT NULL,          -- letrehozva, statusz, felelos, hatarido, prioritas, megjegyzes, ora
  from_value text,
  to_value   text,
  note       text NOT NULL DEFAULT '',
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS todo_events_todo_idx ON todo_events(todo_id, at);
