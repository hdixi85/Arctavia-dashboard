-- Dani 2026-12-16: „ha nem igényel választ … eltűnik tőlünk, és a levelezésünkben olvasott lesz”.
-- A chat utasítása pontosítva (tájékoztató levél, újabb levelezésben folytatott ügy → nem kell válasz) → a meglévő, el nem küldött,
-- kézzel nem átírt tervezetek egyszer újra a chathez kerülnek.
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "nem kell válasz: tájékoztató / újabb levelezésben folytatott ügy (Dani 2026-12-16) – régi tervezetek újra a chathez"}'::jsonb);
