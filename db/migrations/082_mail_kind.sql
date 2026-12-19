-- 082 (Dani 2026-12-19: „a tartalmat is jobban értelmezze … a data license emaileket felismerni, hogy ezek nem játékok”; „A”):
-- a levelezés fajtája a Claude szerint (idézettel ellenőrizve). Nem játékról szóló üzleti ajánlatból (adatlicenc, szolgáltatás) nem lesz játék-adatlap
-- és Publisher Score, és a levelezés „Nem igényel választ” (lezárva + olvasott) – Dani ezeket máshonnan intézi.
ALTER TABLE mail_threads ADD COLUMN IF NOT EXISTS mail_kind text,
  ADD COLUMN IF NOT EXISTS mail_kind_quote text;
-- a chat utasítása változott (melléklet-szöveg, levélfajta) → a meglévő, el nem küldött tervezetek egyszer újra a chathez kerülnek
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
  ON CONFLICT (key) DO UPDATE SET value = jsonb_build_object('at', now()), updated_at = now();
