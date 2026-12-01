-- 005: „Nincs válasz” javaslat (kéretlen marketing-, lokalizációs, promóciós ajánlatok)
ALTER TABLE mail_threads ADD COLUMN no_reply_suggested boolean NOT NULL DEFAULT false;
ALTER TABLE mail_threads ADD COLUMN no_reply_reason text NOT NULL DEFAULT '';
