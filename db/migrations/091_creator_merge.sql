-- Creator kézi összevonása (V1.8 11.: „Azonos személy több csatornája közös creator_id … kézi merge lehetőség”).
-- Az összevont (megszűnő) creator rejtve marad (deleted_at), és erre mutat, hogy melyikbe olvadt be (a régi link így átirányítható).
ALTER TABLE creators ADD COLUMN IF NOT EXISTS merged_into uuid REFERENCES creators(id) ON DELETE SET NULL;
