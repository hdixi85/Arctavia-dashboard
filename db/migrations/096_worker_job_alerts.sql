-- 4. csomag (Dani 2026-12-20: „Mehet a 4 es”): elakadt / ismétlődően hibázó háttérfeladat jelzése.
-- started_at: a kör indulása (ha régebbi, mint a last_run_at, akkor most fut); fail_streak: egymás utáni hibás körök;
-- alerted_at / alert_kind: az adminok egyszer kapnak értesítést egy gondról, a helyreállás törli.
ALTER TABLE worker_jobs ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE worker_jobs ADD COLUMN IF NOT EXISTS fail_streak integer NOT NULL DEFAULT 0;
ALTER TABLE worker_jobs ADD COLUMN IF NOT EXISTS alerted_at timestamptz;
ALTER TABLE worker_jobs ADD COLUMN IF NOT EXISTS alert_kind text;
