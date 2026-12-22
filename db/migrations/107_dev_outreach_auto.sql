-- Proaktív fejlesztő-megkeresés 12 órás automatikus küldéssel (Dani 2026-12-21, az állapotlista-szálon át: „ezeknel 12ora legyen”;
-- itt jóváhagyva 2026-12-22: „Igen mehet” – a terv: „Ha 12 órán belül nem nyúlsz hozzá, kimegy … az automatikusra kisebb külön határ”, napi 10).
-- TUDATOS ELTÉRÉS a „megkeresés soha nem automatikus” szabálytól. Csak a Claude által írt, az app által ellenőrzött, igazolt forrású (felderítés /
-- forrással ellenőrzött) címre szóló piszkozat; ha bárki hozzányúl (átírja, „Ne küldd magától”, „Nem érdekel”), nem megy ki magától.
-- A közös napi 25-ös megkeresési limit és Márk CC változatlan; a „Levélküldés” vészleállítás megállítja.

ALTER TABLE dev_outreach ADD COLUMN auto_send_at timestamptz;          -- ekkor megy sorba magától (NULL = csak „Elküldöm” gombbal)
ALTER TABLE dev_outreach ADD COLUMN auto_queued_at timestamptz;        -- magától került sorba (a napi automatikus határhoz)
CREATE INDEX dev_outreach_auto ON dev_outreach(auto_send_at) WHERE status = 'piszkozat' AND auto_send_at IS NOT NULL;

INSERT INTO app_settings (key, value) VALUES ('dev_outreach.auto', '{"enabled": true, "dailyMax": 10}')
  ON CONFLICT (key) DO NOTHING;
