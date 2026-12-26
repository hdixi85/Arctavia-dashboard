-- Dani 2026-12-26 (Body Mind Games): a levélben kapott promókódot az app nem ismerte fel, ezért a válasz mégis buildet kért.
-- 1) A régi levelek, amelyekben névvel megadott kód állhat, újra átnézhetők (a kulcstár ismétlést nem vesz fel); a már átvett kulcsú levélhez nem nyúlunk.
DELETE FROM qa_key_scans x USING mail_messages m
 WHERE m.id = x.message_id AND m.direction = 'in' AND x.added = 0
   AND m.body_text ~* '(promo(tion(al)?)?|redeem|redemption|voucher|activation|download|review|press|meta|quest|oculus|steam|store|game|beta|playtest)[ -]?(codes?|keys?)';
-- 2) Az el nem küldött, kézzel nem átírt választerv, amely ilyen levélre buildet kér, egyszer újra a chathez kerül (csak ezek).
UPDATE briefing_items b SET data = b.data || '{"replyIncomplete": ["Kapott kód / kulcs mellett buildet kért"]}'::jsonb
  FROM drafts d JOIN mail_threads t ON t.id = d.thread_id JOIN mail_messages m ON m.id = t.last_inbound_id
 WHERE b.thread_id = t.id AND b.last_message_id = t.last_message_id AND b.source = 'chat' AND d.status = 'aktiv' AND NOT d.edited AND d.source <> 'utankovetes'
   AND t.state = 'valaszra_var' AND t.hidden_at IS NULL AND d.body ~* '\m(builds?|release channel)\M'
   AND m.body_text ~* '(promo(tion(al)?)?|redeem|redemption|voucher|activation|meta store|quest|steam)[ -]?(codes?|keys?)';
-- 3) A csak HTML-ben érkezett régi levelek olvashatóbb szövege: a benne maradt HTML-jelek visszaalakítása.
UPDATE mail_messages SET body_text = replace(replace(replace(replace(replace(replace(body_text, '&nbsp;', ' '), '&quot;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&')
 WHERE body_text ~ '&(amp|lt|gt|quot|nbsp|#39);' AND position(E'\n' in body_text) = 0;
