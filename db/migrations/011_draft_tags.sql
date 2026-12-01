-- 011: tervezet-címkék (nem blokkolnak): „Időpont” / „Pénzügy” van a válaszban – érdemes ránézni
ALTER TABLE drafts ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
