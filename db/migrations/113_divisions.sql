-- Feladatok kiosztása a divízióknak (Dani, 2026-12-22: „a feladatom az legyen, hogy kiosztom a divízióknak … ha megakad, akkor valakire kerül”).
-- A nézet (kiosztásra vár / divízióknál / emberre vár / kész) a mezőkből számolódik (src/lib/tasks.ts FLOW) – külön állapotmező nincs.
ALTER TABLE todos ADD COLUMN division text CHECK (division IN ('levelezes', 'projektek', 'marketing'));
ALTER TABLE todos ADD COLUMN division_run uuid;                       -- minden kiosztás új azonosító: elavult eredményt nem fogadunk el
ALTER TABLE todos ADD COLUMN division_tries integer NOT NULL DEFAULT 0; -- hányszor utasította vissza az app a Claude eredményét
ALTER TABLE todos ADD COLUMN division_hint text CHECK (division_hint IN ('levelezes', 'projektek', 'marketing')); -- a Claude javaslata
ALTER TABLE todos ADD COLUMN division_why text NOT NULL DEFAULT '';
ALTER TABLE todos ADD COLUMN assigned_by uuid REFERENCES users(id);
ALTER TABLE todos ADD COLUMN assigned_at timestamptz;
ALTER TABLE todos ADD COLUMN result text NOT NULL DEFAULT '';
ALTER TABLE todos ADD COLUMN result_sources jsonb NOT NULL DEFAULT '[]';
ALTER TABLE todos ADD COLUMN result_at timestamptz;
CREATE INDEX todos_division_idx ON todos(assigned_at) WHERE division IS NOT NULL AND result_at IS NULL AND deleted_at IS NULL;

ALTER TABLE task_suggestions ADD COLUMN division text CHECK (division IN ('levelezes', 'projektek', 'marketing'));
ALTER TABLE task_suggestions ADD COLUMN division_why text NOT NULL DEFAULT '';
