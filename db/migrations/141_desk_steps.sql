-- Az Asztalra vitt játék lépései (Dani 2026-12-29: „addig is mar a jatek mehetne asztalra utana viszont a fejlesztovel kene idopontot egyeztetni (de csak miutan csinaltal mind a ket jatekrol egy atfogo elemzest)”).
-- A teszt utáni döntés levele többféle lehet: a teszt eredménye, rövid „megkaptuk, nézzük” levél, vagy az elemzés utáni időpont-egyeztetés.
ALTER TABLE qa_decisions ADD COLUMN letter_kind text NOT NULL DEFAULT 'teszt' CHECK (letter_kind IN ('teszt', 'varunk', 'idopont'));
