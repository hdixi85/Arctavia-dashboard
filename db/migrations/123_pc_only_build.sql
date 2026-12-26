-- Dani 2026-12-26 (L1FE: ON THE RUN): PC-s játéknál nem kérünk Quest-buildet. Az el nem küldött, kézzel nem átírt tervezet, amely Questet említ, egyszer újra a chathez kerül:
-- csak ezeket írjuk újra (nem minden tervezetet), hogy a Claude-keret ne fogyjon feleslegesen. A PC-s / VR besorolást az app és a chat dönti el.
UPDATE briefing_items b SET data = b.data || '{"replyIncomplete": ["Quest-build kérése – PC-s játéknál csak Steam"]}'::jsonb
  FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
 WHERE b.thread_id = t.id AND b.last_message_id = t.last_message_id AND b.source = 'chat' AND d.status = 'aktiv' AND NOT d.edited AND d.source <> 'utankovetes'
   AND t.state = 'valaszra_var' AND t.hidden_at IS NULL AND d.body ~* 'quest|release channel';
