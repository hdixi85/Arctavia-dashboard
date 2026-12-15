-- V1.8 9.: Publisher Score – 1. lépés (Dani, 2026-12-15: „a projektek jól fel legyenek mérve…”, 60 alatt „A”: udvarias elutasító tervezet jóváhagyással).
-- A chat (külső AI) szempontonként 0–10 pontot ad bizonyítékkal (szó szerinti idézet); a 0–100-at a szerver számolja.
-- Hiányzó szempont = null (nem nulla) → csak előzetes pont min–max sávval. Minden értékelés új sor (előzmény megmarad).
CREATE TABLE publisher_scores (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id       uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  basis_key       text NOT NULL,                 -- melyik levél / store-adat / deck állapotra épül
  rubric_version  int NOT NULL DEFAULT 1,
  game_name       text NOT NULL DEFAULT '',
  dims            jsonb NOT NULL,                -- {kulcs: {rating 0–10|null, quote, source: store|level|null, note}}
  score_min       numeric(5,1) NOT NULL,         -- hiányzó szempont 0 ponttal
  score_max       numeric(5,1) NOT NULL,         -- hiányzó szempont teljes ponttal (teljes adatnál = score_min)
  trust           int NOT NULL,                  -- adatbizalom 0–100 (nem azonos a Publisher Score-ral)
  prescreen       text NOT NULL CHECK (prescreen IN ('atment', 'nem_ment_at', 'adat_kell')),
  pros            jsonb NOT NULL DEFAULT '[]',
  risks           jsonb NOT NULL DEFAULT '[]',
  conflicts       jsonb NOT NULL DEFAULT '[]',
  source          text NOT NULL DEFAULT 'chat' CHECK (source IN ('chat', 'ember')),
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX publisher_scores_thread ON publisher_scores(thread_id, created_at DESC);
