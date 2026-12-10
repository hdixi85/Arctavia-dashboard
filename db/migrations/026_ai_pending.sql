-- V1.8: ha nincs teljes, küldhető választerv (az AI nem érhető el, vagy a tartalék-szabály nem tud teljes választ írni),
-- a szál „AI-feldolgozásra vár” – nem kerül kitöltendő sablon a felhasználó elé, és nem számít döntésnek.
ALTER TABLE mail_threads ADD COLUMN ai_pending_at timestamptz;
ALTER TABLE mail_threads ADD COLUMN ai_pending_reason text NOT NULL DEFAULT '';
-- automatikus újrapróbálások száma (költségvédelem: nincs végtelen fizetett újrapróbálás)
ALTER TABLE mail_threads ADD COLUMN ai_pending_attempts int NOT NULL DEFAULT 0;
-- melyik bejövő levélre vár a válasz (új levélnél a számláló újraindul)
ALTER TABLE mail_threads ADD COLUMN ai_pending_message_id uuid;
CREATE INDEX mail_threads_ai_pending_idx ON mail_threads (ai_pending_at) WHERE ai_pending_at IS NOT NULL;

-- Meglévő, kitöltendő részt tartalmazó (nem kézzel szerkesztett) tartalék-tervezetek: elavulnak, a szál AI-feldolgozásra vár
-- (külső módban a chat a következő futáskor újraírja; API módban az automatikus újrapróbálás pótolja).
WITH bad AS (
  UPDATE drafts SET status = 'elavult', updated_at = now()
   WHERE status = 'aktiv' AND NOT edited
     AND body ~* '\[(add [^]]*here|ide írd[^]]*|date|dátum|amount|összeg|percentage|százalék)\]'
     AND NOT EXISTS (SELECT 1 FROM send_approvals a WHERE a.draft_id = drafts.id)
  RETURNING thread_id, reply_to_message_id
)
UPDATE mail_threads t SET ai_pending_at = now(), ai_pending_reason = 'nem_teljes', ai_pending_attempts = 0, ai_pending_message_id = bad.reply_to_message_id
  FROM bad WHERE t.id = bad.thread_id AND t.state = 'valaszra_var';
