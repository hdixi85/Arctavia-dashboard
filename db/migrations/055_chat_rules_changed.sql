-- 2026-12-15 (Dani: „Igen, csináld meg az újrabesorolást”): a chat utasítása megváltozott („új címzett” = akinek mi írnánk először;
-- az ár megkérdezése nem pénzügyi ajánlat). Az ennél korábban megírt, még el nem küldött és kézzel nem átírt tervezetek
-- egyszer újra a chathez kerülnek (rewriteForNewRules), hogy a jelenlegi szabályok szerint kapjanak témát (autoCategory).
-- Ha később újra változik az utasítás, ezt az időpontot kell frissíteni.
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "új címzett + ár megkérdezése – régi tervezetek újrabesorolása"}'::jsonb);
