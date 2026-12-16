-- Dani 2026-12-16: „valódi levél a spambe, és az app nem szól róla”. A régi előszűrő a nem közvetlenül nekünk címzett (BCC-s)
-- és a küldőprogrammal küldött leveleket átnézés nélkül kidobta. Ezeket elfelejtjük, hogy a következő spam-ellenőrzés
-- (a Gmail Spam mappa utolsó 14 napja) az új szűrővel újra átnézze őket. Ember által eldöntött sort nem érint.
DELETE FROM spam_candidates WHERE status = 'uj' AND legit = false AND reason = 'Tömeges vagy nem nekünk címzett levél.';
DELETE FROM app_settings WHERE key = 'spam.last_scan';
