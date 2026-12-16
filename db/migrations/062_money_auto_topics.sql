-- 5.3 – Dani 2026-12-16 („A: Igen”, „B: Igen”; tudatos eltérés a V1.8-tól, amely szerint pénzügyi kérdésnél mindig ember dönt):
--  A) az előszűrésen nem átment játék elutasítása akkor is mehet magától, ha a fejlesztő pénzt / finanszírozást kér (semmit nem vállalunk);
--  B) pénzügyi / feltétel-kérdésre a köszönő levél („a részletekről az értékelés után beszélünk”) mehet magától, a döntés feladat-javaslatként marad.
-- A chat utasítása változott → a meglévő, el nem küldött, kézzel nem átírt tervezetek egyszer újra a chathez kerülnek besorolásra.
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "pénzügyi kérésnél is önálló elutasítás / köszönő levél (Dani 2026-12-16: A, B) – régi tervezetek újrabesorolása"}'::jsonb);
