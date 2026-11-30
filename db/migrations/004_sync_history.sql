-- 004: kíméletes Gmail-szinkron – csak a megváltozott szálakat töltjük le (szál historyId alapján)
ALTER TABLE mail_threads ADD COLUMN provider_history_id text;
