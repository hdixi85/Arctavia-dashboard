-- Publisher Score 3. szabályverzió (Dani 2026-12-16: „javíts ki ezt a 3-at”, „a régi játékoknál is a Publisher Score jelenjen meg”):
-- bolti leírás idézetével is legfeljebb 7 pont, a legtöbb értékelésű hasonló játék kimarad (legalább 4-nél), wishlist-mérce a saját adatokból.
-- Ez a jelzés a workert (rescoreDue) indítja: a meglévő pontokat az app a chat korábbi bemenetéből azonnal újraszámolja az új szabállyal
-- (a régi értékelés megmarad), a chat pedig a szabályverzió miatt (2 → 3) minden szálat újra megkap teljes újrapontozásra.
INSERT INTO app_settings (key, value, updated_at) VALUES ('publisher_score.recalc', '{"reason": "rubric 3"}', now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
