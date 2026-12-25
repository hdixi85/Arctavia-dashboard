-- Dani 2026-12-25 (átnézés, „Igen, kezdd a javításokat”): két szabály ellentmondott egymásnak – a szolgáltatói ajánlatra az egyik szerint udvarias nemet írunk,
-- a másik szerint (Dani 2026-12-19, „A”) nem válaszolunk. Az újabb döntés marad: a régi szabály inaktív lesz (a története megmarad, a Szabályok oldalon visszakapcsolható).
WITH r AS (
  UPDATE reply_rules SET status = 'inaktiv', version = version + 1, updated_at = now()
   WHERE kind = 'vallalati' AND status = 'aktiv'
     AND text = 'Szolgáltatási ajánlatra (pl. hang, fejlesztés, marketingügynökség) röviden, udvariasan válaszolj nemlegesen.'
  RETURNING id, version, text, scope, exceptions
), v AS (
  INSERT INTO reply_rule_versions (rule_id, version, text, scope, exceptions, status) SELECT id, version, text, scope, exceptions, 'inaktiv' FROM r RETURNING rule_id
)
INSERT INTO audit_log (action, entity_type, entity_id, details)
SELECT 'reply_rule_off', 'reply_rule', rule_id::text, '{"reason": "Szolgáltatói ajánlatra nem válaszolunk (Dani 2026-12-19, megerősítve 2026-12-25)"}'::jsonb FROM v;

-- a chat utasítása változott: az el nem küldött, kézzel nem írt tervezetek egyszer újra a chathez kerülnek
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
