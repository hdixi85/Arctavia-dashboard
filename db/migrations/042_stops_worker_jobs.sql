-- 20. Vészleállítás + háttérfolyamatok állapota (worker-figyelés)
-- A STOP-kapcsolók az app_settings 'stops' kulcsában vannak (nincs új tábla hozzá).
CREATE TABLE IF NOT EXISTS worker_jobs (
  name          text PRIMARY KEY,
  last_run_at   timestamptz,
  last_ok_at    timestamptz,
  last_error    text,
  last_error_at timestamptz,
  runs          bigint NOT NULL DEFAULT 0,
  failures      bigint NOT NULL DEFAULT 0,
  skipped_at    timestamptz            -- utoljára STOP miatt kimaradt
);
