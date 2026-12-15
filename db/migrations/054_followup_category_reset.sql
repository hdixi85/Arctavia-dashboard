-- Emlékeztető-javítás 2. rész (2026-12-15): a chat a régi utasítás szerint minden emlékeztetőt „utankovetes” kategóriával jelölt
-- (elutasításra, „jelentkezünk”-re, pénzügyi tárgyalásra írtat is). A PR #52 óta az új utasítás szerint csak a rutin kérés kap ilyet,
-- de a már jelölt, még el nem küldött emlékeztetők jelölése megmaradt volna, és bekapcsolt Utánkövetésnél ezek kimehettek volna.
-- Ezért az élő (aktív) emlékeztetők kategóriáját egyszer töröljük: ezek jóváhagyásra várnak (ember dönt). Levelet nem küld, mást nem változtat.
WITH reset AS (
  UPDATE drafts SET auto_category = NULL
   WHERE status = 'aktiv' AND source = 'utankovetes' AND auto_category IS NOT NULL
  RETURNING id
)
INSERT INTO audit_log (action, entity_type, entity_id, details)
SELECT 'followup_category_reset', 'draft', id::text, '{"reason": "régi utasítással jelölt emlékeztető – ember dönt"}'::jsonb FROM reset;
