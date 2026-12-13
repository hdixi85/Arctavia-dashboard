-- Hibajavítás folytatása (Dani, 2026-12-13): a tévesen projekthez kötött levél a projekt JÁTÉKÁT is átvette
-- (src/lib/games/index.ts: projekt → játék öröklés), így idegen levelek adatai rossz játék-adatlapra kerülhettek.
-- Itt a döntések: a szál játéka jó / rossz. Rossznál a szál hozzájárulásait (események, adatok, linkek, kapcsolattartók)
-- leszedjük a rossz adatlapról, és a szál újra játékot keres (src/lib/project-links.ts → resetThreadGame).
CREATE TABLE thread_game_reviews (
  thread_id   uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  outcome     text NOT NULL CHECK (outcome IN ('jo', 'rossz')),
  reason      text NOT NULL DEFAULT '',
  removed     jsonb NOT NULL DEFAULT '{}',
  decided_by  uuid REFERENCES users(id),
  decided_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, game_id)
);
