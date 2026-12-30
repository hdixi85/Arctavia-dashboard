-- Creator-megkeresés 12 óra után magától (Dani 2026-12-30: „2. Ok”; naponta legfeljebb 10). TUDATOS ELTÉRÉS a „creatorokat az app nem keres meg magától” szabálytól:
-- csak ember által leokézott creatornak, csak a Claude által írt és ellenőrzött, érintetlen e-mail; fizetett és embargós anyagot mindig ember küld.
-- A most is váró piszkozatok nem kapnak határidőt (azok csak az „Elküldöm” gombbal mennek).
ALTER TABLE outreach_drafts ADD COLUMN auto_send_at timestamptz, ADD COLUMN auto_queued_at timestamptz;
CREATE INDEX outreach_drafts_auto ON outreach_drafts(auto_send_at) WHERE auto_send_at IS NOT NULL;
INSERT INTO app_settings (key, value) VALUES ('outreach.auto', '{"enabled": true, "dailyMax": 10}') ON CONFLICT (key) DO NOTHING;
