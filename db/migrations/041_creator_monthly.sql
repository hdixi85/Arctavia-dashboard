-- V1.4 / 11.: a creatorlista általános frissítése havonta egyszer (+ kézi gomb); a sikertelen kísérlet nem számít frissítésnek
ALTER TABLE creator_channels ADD COLUMN IF NOT EXISTS measure_attempt_at timestamptz;
