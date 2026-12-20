-- 2026-12-20 (Dani: „Szinkronizálja le – olvassa a Gmail elküldötteket, értelmezze és kategorizálja”):
-- a mi kimenő levelünk fajtája (a Claude sorolja be, szó szerinti idézettel). Elutasítás / köszönő / nemleges / lezáró levél után nincs emlékeztető –
-- akkor is, ha a Gmailből vagy kézzel ment ki.
ALTER TABLE mail_messages ADD COLUMN sent_kind text CHECK (sent_kind IN ('elutasitas', 'koszono', 'nemleges', 'lezaras', 'erdemi', 'egyeb'));
ALTER TABLE mail_messages ADD COLUMN sent_kind_quote text;
ALTER TABLE mail_messages ADD COLUMN sent_kind_at timestamptz;

-- 2026-12-20 (átnézés): a Spam mappa ismert levelezéseinél levélenként figyelünk (a második spambe került partner-válasz se vesszen el)
ALTER TABLE spam_candidates ADD COLUMN message_id text;

-- Dani 2026-12-20 („Maradjon 7”): a fejlesztő saját platform-állítása legfeljebb 7 pont – a meglévő pontok újraszámolása
INSERT INTO app_settings (key, value, updated_at) VALUES ('publisher_score.recalc', '{"reason": "platform max 7 (fejlesztői állítás)"}', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
