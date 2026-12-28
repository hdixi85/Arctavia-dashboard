-- Dani 2026-12-27 (a tesztelő képernyőképe: „This isn't a valid code”; „Igen, építsd meg a gombot és a két levéljavítást”).
-- 1) „Nem működik a kulcs”: a tesztelő jelzi (app / Slack) → a kulcs „hibas” (nem adjuk ki többet), a feladat másik kulcsot kap, vagy megírjuk a kérést a fejlesztőnek.
ALTER TABLE game_keys DROP CONSTRAINT IF EXISTS game_keys_status_check;
ALTER TABLE game_keys ADD CONSTRAINT game_keys_status_check CHECK (status IN ('szabad', 'kiosztva', 'kiadva', 'bevaltva', 'visszavonva', 'hibas'));
CREATE TABLE qa_key_problems (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id      uuid NOT NULL REFERENCES qa_assignments(id) ON DELETE CASCADE,
  key_id             uuid NOT NULL REFERENCES game_keys(id),
  reported_by        uuid REFERENCES users(id),
  source             text NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'slack')),
  status             text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'megoldva', 'lezarva')),
  thread_id          uuid REFERENCES mail_threads(id) ON DELETE SET NULL,     -- a fejlesztő levelezése, ahová az új kulcsot kérő levél készült
  draft_id           uuid REFERENCES drafts(id) ON DELETE SET NULL,
  inbound_message_id uuid REFERENCES mail_messages(id) ON DELETE SET NULL,    -- a levelezés utolsó bejövő levele a jelzéskor (új levélnél már a Claude ír)
  letter             text NOT NULL DEFAULT '',                                -- a kérő levél szövege (ha nem lehetett tervezetet készíteni, másolható)
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz
);
CREATE UNIQUE INDEX qa_key_problems_open_uq ON qa_key_problems(assignment_id) WHERE status = 'nyitott';
CREATE INDEX qa_key_problems_draft_idx ON qa_key_problems(draft_id) WHERE draft_id IS NOT NULL;

-- 2) A jóváhagyott levélnél a Claude indoklása is megmarad („miért kell embernek döntenie”). NULL = a mérés előtti levél vagy nem volt indoklás.
ALTER TABLE send_approvals ADD COLUMN human_reason text;

-- 3) Pontosabb témabesorolás: a még el nem küldött, kézzel nem átírt tervezetek egyszer újra a chathez kerülnek (lásd 055).
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "hol tart az értékelés / küldöm a kulcsot → koszono; kötelező, konkrét humanReason"}'::jsonb);
