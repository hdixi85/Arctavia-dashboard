-- YouTuber-felkutatás Dani utasítására (2026-12-18): „Felkutat, levelet még nem ír, de ha leokézom, felveszi a listára és ír nekik” – „Elküldöm gombbal legyen”.
-- 1) A creator-keresés köthető egy saját játékhoz (ehhez illő creatorokat keres a Claude).
-- 2) Az „OK – felvesz és megkeres” után a megkereső levelet a Claude írja meg (külső AI mód); az app ellenőrzi, és piszkozatként Dani elé teszi.
--    Kiküldés csak az „Elküldöm” gombbal (jóváhagyás + sorba állítás; napi limit, Márk CC). Ebből a táblából semmi nem megy ki.
ALTER TABLE influencer_searches ADD COLUMN IF NOT EXISTS game_id uuid REFERENCES games(id) ON DELETE SET NULL;

CREATE TABLE outreach_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id   uuid NOT NULL REFERENCES creators(id) ON DELETE CASCADE,
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  result_id    uuid REFERENCES influencer_results(id) ON DELETE SET NULL,   -- melyik keresési találatból (ha onnan jött)
  goal         text NOT NULL CHECK (goal IN ('bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett')),
  brand        text NOT NULL CHECK (brand IN ('arctavia', 'xreal')),
  channel      text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'x', 'instagram', 'discord', 'tiktok', 'egyeb')),
  cc_mark      boolean NOT NULL DEFAULT true,
  template_id  uuid REFERENCES outreach_templates(id) ON DELETE SET NULL,      -- „sablon + AI” mód: a chat ehhez igazítja
  embargo_at   timestamptz,
  status       text NOT NULL DEFAULT 'chatre_var' CHECK (status IN ('chatre_var', 'kesz', 'kihagyva')),
  note         text NOT NULL DEFAULT '',
  draft_id     uuid REFERENCES outreach_drafts(id) ON DELETE SET NULL,
  requested_by uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  done_at      timestamptz
);
CREATE UNIQUE INDEX outreach_requests_open ON outreach_requests(creator_id, game_id) WHERE status = 'chatre_var';
CREATE INDEX outreach_requests_queue ON outreach_requests(created_at) WHERE status = 'chatre_var';
