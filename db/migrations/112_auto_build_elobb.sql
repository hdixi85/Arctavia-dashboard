-- Dani 2026-12-22 („itt menjen automatikusan a levelezes mert addig nem targyalunk ilyenekrol ameg nincs steam vagy meta build video stb”):
-- új önálló téma „Üzleti kérdés Steam- / Quest-build nélkül” – a felvásárlásról, jogokról, finanszírozásról szóló levélre udvarias válasz: előbb build + videó.
-- TUDATOS ELTÉRÉS a 2026-12-17-i 5A döntéstől (szerződés / jogok szó a bejövő levélben → ember dönt) – csak ebben a témában, a küldés előtt ellenőrzött
-- feltételekkel (nincs Steam- / Quest-build, nincs aláírandó szerződés / NDA, nincs „Kell” döntés, legfeljebb 2 ilyen levél levelezésenként).
ALTER TABLE autonomy_categories DROP CONSTRAINT IF EXISTS autonomy_categories_key_check;
ALTER TABLE autonomy_categories ADD CONSTRAINT autonomy_categories_key_check
  CHECK (key IN ('elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas', 'nemleges', 'lezaras', 'qa_visszajelzes', 'build_elobb'));
INSERT INTO autonomy_categories (key, count_reason) VALUES ('build_elobb', 'Új téma') ON CONFLICT (key) DO NOTHING;
-- Dani kifejezetten automatikusat kért: ha a „Köszönő / átnézzük” témát egy (ma is aktív) admin már élesben bekapcsolta, ez is az ő nevében indul;
-- különben jóváhagyásos marad. Kikapcsolni a Levelek → Önállóság oldalon lehet.
UPDATE autonomy_categories b SET mode = 'auto', dry_run = false, changed_by = k.changed_by, changed_at = now(), note = 'Bekapcsolva Dani kérésére (2026-12-22).'
  FROM autonomy_categories k JOIN users u ON u.id = k.changed_by AND u.active AND u.role = 'admin'
 WHERE b.key = 'build_elobb' AND k.key = 'koszono' AND k.mode = 'auto' AND NOT k.dry_run;

-- a chat utasítása változott → a meglévő, el nem küldött tervezetek egyszer újra a chathez kerülnek besorolásra (pl. a felvásárlásos levelek)
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "Dani 2026-12-22: új téma – üzleti kérdés Steam- / Quest-build nélkül; Windows-buildet nem próbálunk ki"}'::jsonb);
