-- 1b: üzleti kalkulátor a játékadatlapon (verziózva, mint a projekteknél)
CREATE TABLE game_finance_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  version     int NOT NULL,
  inputs      jsonb NOT NULL,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_id, version)
);
