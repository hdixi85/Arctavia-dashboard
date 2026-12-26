-- Dani 2026-12-26: külső AI módban a szabályalapú sablon nem válasz (egy ötlet-szakaszban lévő projekttől videót, csapatméretet, eladást kért).
-- A már bent lévő, el nem küldött, kézzel nem átírt sablon-tervezetek elavultak lesznek, a levelezés „AI-feldolgozásra vár”: a választ a Claude írja meg.
-- Amit a Claude írt (briefing_items, source = 'chat'), vagy amit ember írt át, és ami küldés alatt van, marad.
WITH tpl AS (
  UPDATE drafts d SET status = 'elavult', updated_at = now()
    FROM mail_threads t
   WHERE t.id = d.thread_id AND d.status = 'aktiv' AND d.source = 'ai' AND NOT d.edited AND t.state = 'valaszra_var'
     AND coalesce((SELECT s.value #>> '{}' FROM app_settings s WHERE s.key = 'ai.mode'), 'kulso') <> 'api'
     AND d.body ~ '(To evaluate it properly, could you please also send:|We will review the project and get back to you after our evaluation|We are not able to take part in this at the moment|Ahhoz, hogy érdemben értékelni tudjuk, kérnénk még:|Átnézzük a projektet, és az értékelés után jelentkezünk|Jelenleg nem tudunk ebben részt venni)'
     AND NOT EXISTS (SELECT 1 FROM briefing_items b WHERE b.draft_id = d.id AND b.source = 'chat' AND coalesce(b.data->>'reply', '') <> '')
     AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = d.id AND j.status IN ('sorban', 'kuldes_alatt', 'ellenorzes_alatt'))
  RETURNING d.thread_id)
UPDATE mail_threads t SET ai_pending_at = now(), ai_pending_reason = 'ai_kell', ai_pending_attempts = 1, ai_pending_message_id = t.last_inbound_id, updated_at = now()
  FROM tpl WHERE tpl.thread_id = t.id;
