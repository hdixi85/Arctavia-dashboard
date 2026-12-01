-- 008: AI-projektkövetés – a levelek (a mi válaszaink is) alapján frissülő projektállapot, romló deal jelzése, automatikus Asztalon-projekt

ALTER TABLE projects
  ADD COLUMN deal_health     text NOT NULL DEFAULT 'rendben' CHECK (deal_health IN ('rendben', 'romlik')),
  ADD COLUMN deal_issue      text NOT NULL DEFAULT '',
  ADD COLUMN deal_quote      text NOT NULL DEFAULT '',
  ADD COLUMN deal_flagged_at timestamptz,
  ADD COLUMN auto_created    boolean NOT NULL DEFAULT false;

-- melyik levélig követte már az AI a szálat (egy levélre csak egyszer fut)
ALTER TABLE mail_threads ADD COLUMN tracked_message_id uuid REFERENCES mail_messages(id) ON DELETE SET NULL;

-- az AI által felvett kérdés („Hogyan viszonyulunk hozzá…?”) megkülönböztetése
ALTER TABLE project_decisions ADD COLUMN source text NOT NULL DEFAULT 'kezi' CHECK (source IN ('kezi', 'ai'));

-- a meglévő levelekre nem fut utólag (nem hoz létre projektet régi levelekből); csak az új levelekre
UPDATE mail_threads SET tracked_message_id = last_message_id;
