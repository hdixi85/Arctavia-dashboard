-- 8. QA – a fejlesztő levelében érkezett tesztkulcs magától a kulcstárba kerül (Dani 2026-12-22: „1. Ok” – a kérdés: „A fejlesztők levélben
-- küldött kulcsait az app magától tegye be a kulcstárba?”). A kulcs itt is csak titkosítva tárolódik; naplóba, értesítésbe, a Claude-nak soha.
-- A kiadás szabályai nem változnak: Admin jóváhagyása vagy a 12 órás javaslat (migráció 106), addig leállítható.
ALTER TABLE game_keys ADD COLUMN source text NOT NULL DEFAULT 'kezi' CHECK (source IN ('kezi', 'level'));
ALTER TABLE game_keys ADD COLUMN source_message_id uuid REFERENCES mail_messages(id) ON DELETE SET NULL;
CREATE INDEX game_keys_source_idx ON game_keys(source_message_id) WHERE source_message_id IS NOT NULL;

-- Melyik levelet néztük már át (játékonként: ha a levelezést másik játékhoz kötik, újra átnézi). A kulcs nem kerül ide.
CREATE TABLE qa_key_scans (
  message_id  uuid PRIMARY KEY REFERENCES mail_messages(id) ON DELETE CASCADE,
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  added       int NOT NULL DEFAULT 0,
  skipped     jsonb NOT NULL DEFAULT '{}',        -- ok → darab (pl. {"nem_mukodik": 1})
  scanned_at  timestamptz NOT NULL DEFAULT now()
);

-- A régi levelek kulcsai is (Dani 2026-12-22: „A regieket is kuldje ki es tegye be”): az élesítéskor egyszer az összes eddigi levelet átnézi.
-- Ezek között lehet már beváltott kulcs – az értesítés és a javaslat szövege ezt jelzi. Ki- és visszakapcsoláskor a „since” az új időpont lesz.
INSERT INTO app_settings (key, value) VALUES ('qa.key_import', '{"enabled": true, "since": "2000-01-01T00:00:00Z"}')
  ON CONFLICT (key) DO NOTHING;
