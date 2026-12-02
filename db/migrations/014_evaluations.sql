-- 014: AI üzleti értékelés (11 szempont, 0–100 pont, adatbizonyosság; TÉNY / ÁLLÍTÁS / BECSLÉS jelölés)
CREATE TABLE game_evaluations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id   uuid NOT NULL UNIQUE REFERENCES mail_threads(id) ON DELETE CASCADE,
  basis_key   text NOT NULL,                  -- mire épült (utolsó levél + store-adat); ha nem változik, nem értékelünk újra
  score       int CHECK (score BETWEEN 0 AND 100),
  certainty   text NOT NULL CHECK (certainty IN ('magas', 'kozepes', 'alacsony')),
  data        jsonb NOT NULL,
  model       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_evaluations_score_idx ON game_evaluations(score DESC NULLS LAST);
