-- 106: hangasszisztens prémium (felhős) felolvasó hangja – Google (Chirp 3: HD) / ElevenLabs (Dani 2026-12-21: „Mehet a terv”).
-- Karakter-alapú díj, ezért külön napló (az ai_calls tokenes; ide nem keverjük). A költés a hangasszisztens havi keretébe számít.
CREATE TABLE voice_tts_usage (
  id        bigserial PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  user_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  provider  text NOT NULL CHECK (provider IN ('google', 'elevenlabs')),
  chars     int NOT NULL DEFAULT 0,
  ok        boolean NOT NULL,
  error     text
);
CREATE INDEX voice_tts_usage_at_idx ON voice_tts_usage(at DESC);
