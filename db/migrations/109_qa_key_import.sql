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

-- Csak az élesítés után érkező levelek: a régi levelekben lévő kulcsot lehet, hogy már beváltotta valaki.
INSERT INTO app_settings (key, value) VALUES ('qa.key_import', jsonb_build_object('enabled', true, 'since', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
  ON CONFLICT (key) DO NOTHING;
