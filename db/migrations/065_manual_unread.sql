-- Dani 2026-12-17 (7A): a kézi „Olvasatlannak jelölöm” nem íródik felül az automatikus olvasottsággal.
-- Az akkori utolsó levél azonosítója: amíg nem jön új levél, az automatikus olvasottság ezt a levelezést kihagyja.
ALTER TABLE mail_threads ADD COLUMN manual_unread_msg uuid;
