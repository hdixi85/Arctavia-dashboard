-- Hangasszisztens „A” (az appba építve), 1. lépés – próba: kérdez és felolvas, semmit nem módosít (Dani 2026-12-20: „1 igen 2 igen”).
-- A beszédet a telefon alakítja szöveggé és olvassa fel; az app a szöveget küldi a Claude API-nak (külön kapcsoló + saját havi keret,
-- a külső AI módtól függetlenül). Itt csak a beszélgetések naplója van: ki mit kérdezett, mit válaszolt, milyen adatot nézett meg.
-- A napló levéltartalmat is idézhet → csak a saját beszélgetéseit látja mindenki (Admin / Csapattag), és a kulcsok kitakarva kerülnek be.

CREATE TABLE voice_conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at  timestamptz NOT NULL DEFAULT now(),
  last_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX voice_conversations_user ON voice_conversations(user_id, last_at DESC);

CREATE TABLE voice_turns (
  id               bigserial PRIMARY KEY,
  conversation_id  uuid NOT NULL REFERENCES voice_conversations(id) ON DELETE CASCADE,
  at               timestamptz NOT NULL DEFAULT now(),
  role             text NOT NULL CHECK (role IN ('user', 'assistant')),
  text             text NOT NULL,
  tools            text[] NOT NULL DEFAULT '{}',   -- a válaszhoz megnézett adatok (eszköznevek)
  error            text                            -- ha a válasz nem sikerült (pl. nincs kredit) – az üzenet, amit a felhasználó hallott
);
CREATE INDEX voice_turns_conv ON voice_turns(conversation_id, at);
