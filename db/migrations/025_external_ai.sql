-- Külső AI mód: az app nem hívja az API-t; a chat (Claude) készíti az összefoglalót / választervet / creator-keresést,
-- és csak betöltésre jó kulccsal tölti be (a kulcsnak csak a hash-e tárolódik).
CREATE TABLE ingest_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash     text NOT NULL UNIQUE,
  label        text NOT NULL DEFAULT '',
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
-- creator-keresés kérése a chatnek (külső módban a „Keresés” gomb ezt rögzíti; a chat futtatja és betölti)
ALTER TABLE influencer_searches DROP CONSTRAINT IF EXISTS influencer_searches_status_check;
ALTER TABLE influencer_searches ADD CONSTRAINT influencer_searches_status_check CHECK (status IN ('sorban', 'fut', 'kesz', 'hiba', 'chatre_var'));
ALTER TABLE influencer_searches ADD COLUMN external boolean NOT NULL DEFAULT false;
-- a választerv forrása: a chat írta (külső mód)
ALTER TABLE briefing_items ADD COLUMN source text NOT NULL DEFAULT 'app';
