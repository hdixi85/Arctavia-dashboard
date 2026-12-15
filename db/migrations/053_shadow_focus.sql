-- 5.3 célzott próbakör (Dani 2026-12-15: „oké”): a creator-kérdés és az utánkövetés témában az általános próbakör nem adott esetet.
--  * kind = 'valasz': a szokásos – egy régi bejövő levélre kellett válaszolni (inbound_message_id = a bejövő levél);
--  * kind = 'utankovetes': egy régi saját levelünkre nem jött válasz, és később emlékeztetőt küldtünk
--    (inbound_message_id = a megválaszolatlan saját levelünk, actual_message_id = az emlékeztetőnk).
ALTER TABLE shadow_tests ADD COLUMN kind text NOT NULL DEFAULT 'valasz' CHECK (kind IN ('valasz', 'utankovetes'));
