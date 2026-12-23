-- Dani 2026-12-23: a már kiment, még nyitott tesztfeladatok Slack-főüzenete is az új formában jelenjen meg (játékleírás, videó) – pl. Padel Panic.
-- Ugyanazt az üzenetet írja át (chat.update), új üzenet nem megy ki. 15 perc késleltetés: addig az élesítés végén már az új worker fut.
INSERT INTO slack_outbox (kind, assignment_id, dedupe, next_at)
SELECT 'qa_status', id, 'qa_status:' || id || ':uj-forma-115', now() + interval '15 minutes'
  FROM qa_assignments WHERE slack_ts IS NOT NULL AND status IN ('assigned', 'in_progress')
ON CONFLICT (dedupe) DO NOTHING;
