-- A játék valódi neve (Dani 2026-12-28: „Epitsd meg a jateknev javitasokat”): eddig a levél tárgya vagy egy másik levelezés témája lett a játék neve.
-- name_by: '' = a program vette a levélből · 'claude' = a levélben / a boltban ellenőrzött név · 'kezi' = ember írta (a Claude nem írja felül)
ALTER TABLE games ADD COLUMN name_by text NOT NULL DEFAULT '' CHECK (name_by IN ('', 'claude', 'kezi'));
ALTER TABLE games ADD COLUMN name_checked_at timestamptz;
CREATE INDEX games_name_check ON games (created_at) WHERE name_checked_at IS NULL AND origin = 'pitch';
