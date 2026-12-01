-- 006: témák (játék / cég) szerinti csoportosítás, rövid tartalmi összefoglaló, linkek; elvetett témajavaslatok
ALTER TABLE mail_threads ADD COLUMN topic text;              -- pl. „Lantern Drift” vagy a cég neve
ALTER TABLE mail_threads ADD COLUMN gist text NOT NULL DEFAULT '';   -- 1–2 mondat: mit akarnak (magyarul)
ALTER TABLE mail_threads ADD COLUMN links jsonb NOT NULL DEFAULT '[]';  -- a levelekből kinyert linkek (címke + url)
CREATE TABLE topic_dismissals (
  topic_key    text PRIMARY KEY,
  dismissed_by uuid REFERENCES users(id),
  at           timestamptz NOT NULL DEFAULT now()
);
