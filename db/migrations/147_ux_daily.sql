-- Napi elakadás-lista (Dani 2026-12-29: „Naponta kerem amlistat az elejen”): egy lista 1 napról vagy 7 napról szól; week_start = az első nap.
ALTER TABLE ux_findings ADD COLUMN days int NOT NULL DEFAULT 7 CHECK (days IN (1, 7));
ALTER TABLE ux_findings DROP CONSTRAINT ux_findings_week_start_key_key;
ALTER TABLE ux_findings ADD CONSTRAINT ux_findings_period_key UNIQUE (week_start, days, key);
