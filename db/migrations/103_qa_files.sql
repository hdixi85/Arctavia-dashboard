-- 8. QA – 2. rész (Dani 2026-12-20: „Kezdheted”): a tesztelő képernyőképet tölthet fel, és videó- / hibajegy-linket adhat az értékeléshez (V1.8 8.:
-- „Rögzíthet screenshotot, videót, hibajegyet”). A beküldött értékelés változatlan marad; a csatolmány külön tábla.
CREATE TABLE qa_files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES qa_assignments(id),
  uploaded_by   uuid REFERENCES users(id),
  kind          text NOT NULL CHECK (kind IN ('kep', 'video', 'hibajegy')),
  name          text NOT NULL DEFAULT '',
  mime          text NOT NULL DEFAULT '',
  size          int NOT NULL DEFAULT 0,
  data          bytea,
  url           text NOT NULL DEFAULT '',
  note          text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CHECK ((kind = 'kep' AND data IS NOT NULL AND url = '') OR (kind <> 'kep' AND data IS NULL AND url <> ''))
);
CREATE INDEX qa_files_assignment_idx ON qa_files(assignment_id) WHERE deleted_at IS NULL;
