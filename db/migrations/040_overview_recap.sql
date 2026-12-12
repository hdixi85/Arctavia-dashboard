-- Ma oldal (2026-12-12): negatív fejlemény rövid címkéje + a chat (Claude) ellenőrzése; hosszú szálak „Eddig” összefoglalója.
ALTER TABLE projects ADD COLUMN deal_label text NOT NULL DEFAULT '';          -- 1–3 szó: mi a negatívum (a chat ellenőrzése után)
ALTER TABLE projects ADD COLUMN deal_checked_at timestamptz;                  -- a chat ellenőrizte a romló-deal jelzést
ALTER TABLE mail_threads ADD COLUMN recap jsonb;                              -- {text, messageId, count, at, by}: „eddig miről beszéltünk”
