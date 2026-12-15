-- 5.3 témánkénti számlálás (Dani 2026-12-15: „Igen csináld meg a számlálást”).
-- Eddig minden közös szabályváltozás minden téma számlálását újraindította. Mostantól csak a szabály témájáét
-- (a minden levélre szóló vagy témához nem köthető hatókörű szabály továbbra is mindet). Egyszeri visszaszámolás:
-- témánként a számlálás kezdete = az utolsó olyan esemény, ami az új szabály szerint is újraindította volna:
--   * közös szabály verziója aktív / kikapcsolt állapottal, a hatóköre (és szerkesztésnél az előző hatóköre) szerint;
--   * kézi újraindítás (audit_log).
-- Csak korábbra hozhatja a kezdetet (soha nem későbbre); ha egy témánál nincs ilyen esemény, nem változik.
WITH v AS (
  SELECT v.changed_at, v.status, v.scope, lag(v.scope) OVER (PARTITION BY v.rule_id ORDER BY v.version) AS prev_scope
    FROM reply_rule_versions v JOIN reply_rules r ON r.id = v.rule_id
   WHERE r.kind = 'vallalati'
), s AS (
  SELECT changed_at, scope AS sc FROM v WHERE status IN ('aktiv', 'inaktiv')
  UNION ALL
  SELECT changed_at, prev_scope FROM v WHERE status IN ('aktiv', 'inaktiv') AND prev_scope IS NOT NULL
), m AS (
  SELECT changed_at,
         CASE lower(btrim(sc))
           WHEN lower('Első válasz egy játékbeküldésre') THEN 'elso_pitch'
           WHEN lower('Store link / anyag bekérése') THEN 'store_link'
           WHEN lower('Rutin creator-kérdés') THEN 'creator_rutin'
           WHEN lower('Utánkövetés') THEN 'utankovetes'
         END AS cat
    FROM s
), ev AS (
  SELECT c.key, m.changed_at AS ts FROM autonomy_categories c JOIN m ON m.cat = c.key OR m.cat IS NULL
  UNION ALL
  SELECT entity_id, at FROM audit_log WHERE action = 'autonomy_count_restart'
), last AS (
  SELECT key, max(ts) AS ts FROM ev GROUP BY key
)
UPDATE autonomy_categories c
   SET count_from = last.ts, count_reason = 'Témánkénti számlálás: utolsó szabályváltozás ebben a témában'
  FROM last
 WHERE last.key = c.key AND last.ts < c.count_from;
