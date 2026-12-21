-- 8. QA – 2. rész (Dani 2026-12-20: „Kezdheted”; döntése: „Magától megy ki” – TUDATOS ELTÉRÉS a 8. / 9. fejezettől és a „nem küld levelet magától” szabálytól):
--  - a tesztek Claude-összefoglalója (az eredeti értékelés változatlan; az idézeteket az app ellenőrzi);
--  - visszajelzés a fejlesztőnek a tesztelés után (folytatjuk + következő lépés / most nem folytatjuk): új önálló téma, alapból KI (jóváhagyásos),
--    admin kapcsolja be (kapu nélkül is). Kritikus hiba, újrateszt, erősen eltérő tesztelői vélemény, szerződés / NDA / kizárólagosság / pénz a levelezésben,
--    vagy „Kell” döntés esetén soha nem megy ki magától.
-- 104: a 100–101 a hangasszisztens-ágé, a 102–103 a QA 2. rész többi része (egyeztetve 2026-12-20).

CREATE TABLE qa_summaries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     uuid NOT NULL REFERENCES games(id),
  report_ids  uuid[] NOT NULL,
  summary     text NOT NULL,
  findings    jsonb NOT NULL DEFAULT '[]',       -- [{text, quote, reportId}] – csak az app által megtalált idézettel
  contradictions jsonb NOT NULL DEFAULT '[]',    -- [{text, quotes: [{quote, reportId}]}]
  dropped     int NOT NULL DEFAULT 0,            -- hány megállapítás esett ki, mert az idézet nem volt meg
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qa_summaries_game_idx ON qa_summaries(game_id, created_at DESC);

CREATE TABLE qa_feedback (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     uuid NOT NULL REFERENCES games(id),
  thread_id   uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  round_key   text NOT NULL,                      -- a tesztkör értékeléseinek (rendezett) azonosítói
  verdict     text NOT NULL CHECK (verdict IN ('folytatjuk', 'nem_folytatjuk')),
  blocks      text[] NOT NULL DEFAULT '{}',       -- miért nem mehet ki magától (kritikus, ujrateszt, elteres, jogi_penz, kell)
  status      text NOT NULL DEFAULT 'var' CHECK (status IN ('var', 'kesz')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz,
  UNIQUE (thread_id, round_key)
);
CREATE INDEX qa_feedback_open_idx ON qa_feedback(thread_id) WHERE status = 'var';

ALTER TABLE autonomy_categories DROP CONSTRAINT IF EXISTS autonomy_categories_key_check;
ALTER TABLE autonomy_categories ADD CONSTRAINT autonomy_categories_key_check
  CHECK (key IN ('elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas', 'nemleges', 'lezaras', 'qa_visszajelzes'));
INSERT INTO autonomy_categories (key, count_reason) VALUES ('qa_visszajelzes', 'Új téma') ON CONFLICT (key) DO NOTHING;
