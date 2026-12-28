-- Tesztek sora (Dani 2026-12-28: „en ezt a kiosztast automatizalnam valamilyen szinten” → „Igen”): alapsorrend VR → Publisher Score → várakozás; a kézzel előre tett
-- játékok elöl, position szerint. NULL = nincs kézzel rendezve.
ALTER TABLE qa_suggestions ADD COLUMN position int;

-- Korábban visszavont kulcs a nyitott feladaton ragadt, ezért másikat nem lehetett adni: ezek leválasztása.
UPDATE qa_assignments a SET key_id = NULL, key_approved_at = NULL, key_approved_by = NULL, updated_at = now()
  FROM game_keys k WHERE k.id = a.key_id AND k.status = 'visszavonva' AND a.status IN ('assigned', 'in_progress');
UPDATE game_keys k SET assignment_id = NULL FROM qa_assignments a WHERE a.id = k.assignment_id AND k.status = 'visszavonva' AND a.status IN ('assigned', 'in_progress');
-- Visszavont feladat ki nem ment Slack-üzenetei nem mehetnek ki.
UPDATE slack_outbox o SET status = 'skipped', last_error = 'A tesztfeladatot visszavonták.'
  FROM qa_assignments a WHERE a.id = o.assignment_id AND a.status = 'cancelled' AND o.status = 'pending' AND o.kind <> 'qa_status';
