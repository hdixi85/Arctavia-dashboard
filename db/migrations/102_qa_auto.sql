-- 8. QA – 2. rész (Dani 2026-12-20: „Kezdheted”): tesztelő-profil az automatikus kiosztáshoz, „Tesztelésre javasolt” játékok,
-- automatikus kiosztás kapcsolója (alapból KI – csak admin kapcsolja be).

-- Tesztelő-profil (V1.8 8.: platformeszköz, VR-tapasztalat, zsáner, elérhetőség; a leterheltséget a nyitott feladatokból számoljuk)
CREATE TABLE qa_tester_profiles (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  devices       text[] NOT NULL DEFAULT '{}',
  vr_experience text NOT NULL DEFAULT 'halado' CHECK (vr_experience IN ('kezdo', 'halado', 'profi')),
  genres        text[] NOT NULL DEFAULT '{}',
  available     boolean NOT NULL DEFAULT true,
  max_open      smallint NOT NULL DEFAULT 2 CHECK (max_open BETWEEN 1 AND 10),
  updated_by    uuid REFERENCES users(id),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- „Tesztelésre javasolt”: a fejlesztő levelében build-link / kulcs / build-melléklet érkezett, és a játékhoz nincs nyitott tesztfeladat.
-- A nyers kulcs NEM kerül ide (csak az, hogy kulcs érkezett); a link csak megbízható tárhelyről.
CREATE TABLE qa_suggestions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id       uuid NOT NULL REFERENCES games(id),
  thread_id     uuid REFERENCES mail_threads(id) ON DELETE SET NULL,
  message_id    uuid REFERENCES mail_messages(id) ON DELETE SET NULL,
  access        text NOT NULL CHECK (access IN ('link', 'kulcs', 'melleklet')),
  build_url     text NOT NULL DEFAULT '',
  status        text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'kiosztva', 'elvetve')),
  auto_note     text NOT NULL DEFAULT '',
  escalated_at  timestamptz,
  assignment_id uuid REFERENCES qa_assignments(id),
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX qa_suggestions_open_uq ON qa_suggestions(game_id) WHERE status = 'nyitott';
CREATE UNIQUE INDEX qa_suggestions_msg_uq ON qa_suggestions(message_id) WHERE message_id IS NOT NULL;
CREATE INDEX qa_suggestions_game_idx ON qa_suggestions(game_id);

INSERT INTO app_settings (key, value) VALUES ('qa.auto_assign', '{"enabled": false}') ON CONFLICT (key) DO NOTHING;
