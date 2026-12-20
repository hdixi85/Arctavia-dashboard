-- Hangasszisztens 2–3. lépés (Dani 2026-12-20: „1. Mindent 2. Ok 3. Jó”, „Folytasd … egyszerre próbálom ki”):
-- adminként szóban kiadott döntés koppintás nélkül végrehajtódik – TUDATOS ELTÉRÉS a CLAUDE.md / V1.8 2.1 szabálytól, Dani döntése.
-- Menet: az asszisztens javaslatot tesz (pontos tartalommal) → felolvassa → csak a KÖVETKEZŐ mondatban elhangzó egyértelmű „igen”-re
-- hajtja végre a szerver (a modell nem tud végrehajtani). Levél: 10 perc várakozás, addig visszavonható („állítsd le” vagy az appban).
-- Minden lépés naplózva: mit javasolt, mit mondott Dani szó szerint, mi lett az eredmény.

CREATE TABLE voice_actions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES voice_conversations(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('level', 'atiras', 'szabaly', 'feladat', 'jegyzet', 'dontes', 'lezaras', 'spam')),
  payload          jsonb NOT NULL,
  readback         text NOT NULL,                  -- amit felolvasott (a pontos tartalom)
  status           text NOT NULL DEFAULT 'javasolt'
                   CHECK (status IN ('javasolt', 'varakozik', 'vegrehajtva', 'elvetve', 'lejart', 'visszavonva', 'sikertelen')),
  confirm_text     text,                           -- Dani szavai szó szerint (az „igen” / „nem”)
  confirmed_at     timestamptz,
  execute_at       timestamptz,                    -- levélnél: a jóváhagyás + 10 perc
  executed_at      timestamptz,
  result           text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX voice_actions_conv ON voice_actions(conversation_id, created_at DESC);
CREATE INDEX voice_actions_due ON voice_actions(execute_at) WHERE status = 'varakozik';

-- Emlékek (3. lépés): amit a beszélgetésekből megjegyez (pl. „mostantól reggel röviden kérem”) – a felhasználó sajátja, az appban látható és törölhető.
CREATE TABLE voice_memories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX voice_memories_user ON voice_memories(user_id, created_at DESC) WHERE deleted_at IS NULL;

-- hangra felvett feladat forrása
ALTER TABLE todos DROP CONSTRAINT IF EXISTS todos_source_check;
ALTER TABLE todos ADD CONSTRAINT todos_source_check CHECK (source IN ('kezi', 'level', 'projekt', 'versenytars', 'qa', 'chat', 'social', 'hang'));
