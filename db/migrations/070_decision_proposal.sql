-- Döntési kártya (Dani 2026-12-17: „legyen ott, miért nekem kell válaszolni, és 1-2 szóban mit válaszolnál – pl. elutasítanám, mert …, vagy folytatnám, mert …”):
-- a Claude javaslata levelezésenként: {action, why, humanReason, messageId} – a messageId az a bejövő levél, amelyre szól (újabb levél után nem látszik).
ALTER TABLE mail_threads ADD COLUMN ai_proposal jsonb;
-- A chat utasítása bővült → a meglévő, el nem küldött, kézzel nem átírt tervezetek egyszer újra a chathez kerülnek (hogy rögtön legyen javaslatuk).
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "döntési kártya: a Claude javaslata (proposal) – a várakozó tervezetek egyszer újra a chathez kerülnek (Dani 2026-12-17)"}'::jsonb);
