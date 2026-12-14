-- Megválaszolt levelezés olvasott (Dani döntése, 2026-12-14: „ha válasz van neki küldve, akkor olvasott legyen a levél”).
-- Melyik saját (utolsó) levelünk miatt jelöltük már olvasottra – így a kézi „Olvasatlannak jelölöm” nem íródik felül.
ALTER TABLE mail_threads ADD COLUMN answered_read_msg uuid;
