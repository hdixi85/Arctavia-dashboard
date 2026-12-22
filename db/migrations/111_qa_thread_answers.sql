-- 8.1/4 (Dani 2026-12-22): a tesztelő a Slack-threadben válaszol, az app beolvassa az értékelő űrlapba.
-- A sorszámozott válaszokat az app a megjegyzésekből (qa_thread_notes) mindig frissen olvassa ki; itt csak a szabad szövegből a Claude által
-- kigyűjtött, szó szerinti idézettel igazolt mezők vannak. Végleges értékelés csak a tesztelő beküldésével lesz.
CREATE TABLE qa_thread_extracts (
  assignment_id uuid PRIMARY KEY REFERENCES qa_assignments(id),
  fields        jsonb NOT NULL DEFAULT '{}',
  note_key      text NOT NULL,                        -- mely üzenetekből (azonosító + szerkesztés ideje) készült
  updated_at    timestamptz NOT NULL DEFAULT now()
);
