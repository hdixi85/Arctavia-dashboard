-- Dani 2026-12-30 („az első levelezések 100, a második 90, a harmadik 70 százaléka maguktól menjen ki”; „build kérése, ha kaptunk, akkor köszönjük, teszteljük és jelentkezünk”):
-- új önálló téma „Folytatás” – rutin második / későbbi válasz. A küldés előtt az app ellenőrzi (src/lib/autonomy.ts, folytatas_feltetel): nincs összeg, ígéret, időpont,
-- szerződés, „Kell” döntés, már tesztelt játék, és legfeljebb 4 ilyen levél megy ki levelezésenként.
ALTER TABLE autonomy_categories DROP CONSTRAINT IF EXISTS autonomy_categories_key_check;
ALTER TABLE autonomy_categories ADD CONSTRAINT autonomy_categories_key_check
  CHECK (key IN ('elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas', 'nemleges', 'lezaras', 'qa_visszajelzes', 'build_elobb', 'folytatas'));
INSERT INTO autonomy_categories (key, count_reason) VALUES ('folytatas', 'Új téma') ON CONFLICT (key) DO NOTHING;
-- ha a „Köszönő / átnézzük” témát egy ma is aktív admin már élesben bekapcsolta, ez is az ő nevében indul; különben jóváhagyásos marad. Kikapcsolni: Levelek → Önállóság.
UPDATE autonomy_categories b SET mode = 'auto', dry_run = false, changed_by = k.changed_by, changed_at = now(), note = 'Bekapcsolva Dani kérésére (2026-12-30).'
  FROM autonomy_categories k JOIN users u ON u.id = k.changed_by AND u.active AND u.role = 'admin'
 WHERE b.key = 'folytatas' AND k.key = 'koszono' AND k.mode = 'auto' AND NOT k.dry_run;
-- a chat utasítása változott → a meglévő, el nem küldött tervezetek egyszer újra a chathez kerülnek besorolásra
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "Dani 2026-12-30: új téma – rutin folytatás; az első levél buildet kér vagy megköszöni"}'::jsonb);
