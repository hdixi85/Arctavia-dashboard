-- Leírás 7.1: elfogadott versenytárs-javaslatból feladat (teendő) a játékhoz tartozó projektben.
ALTER TABLE competitor_action_decisions ADD COLUMN todo_id uuid REFERENCES todos(id) ON DELETE SET NULL;
