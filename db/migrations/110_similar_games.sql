-- 4. rész – 3 hasonló játék (Dani 2026-12-20: „Eleg 3 hasonlo jatek … csak azok relevans jatekok legyenek”; a tervre 2026-12-22-én a becsült
-- eladás szorzóit adta meg). TUDATOS ELTÉRÉS a leírás 7. fejezetétől (5–15 játék).
-- „Nem hasonló” (Admin / Csapattag): a kidobott játék ennél a játéknál / levelezésnél többé nem számít, és a Claude mást keres helyette.
CREATE TABLE ps_peer_exclusions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id   uuid REFERENCES mail_threads(id) ON DELETE CASCADE,
  game_id     uuid REFERENCES games(id) ON DELETE CASCADE,
  store       text NOT NULL CHECK (store IN ('steam', 'quest')),
  ext_id      text NOT NULL,
  name        text NOT NULL DEFAULT '',
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (thread_id IS NOT NULL OR game_id IS NOT NULL)
);
CREATE INDEX ps_peer_exclusions_thread_idx ON ps_peer_exclusions(thread_id);
CREATE INDEX ps_peer_exclusions_game_idx ON ps_peer_exclusions(game_id);

-- a meglévő pontokat az app azonnal újraszámolja (3 hasonló játék, becsült eladás); a Claude az új szabály (5. verzió) szerint a következő futásokban
INSERT INTO app_settings (key, value) VALUES ('publisher_score.recalc', '{"rubric": 5}')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
