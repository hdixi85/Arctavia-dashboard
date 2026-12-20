-- Ütköző szabályok + szabályjavaslat a javításokból (V1.8 5.2; Dani 2026-12-19: „Mehet, álljon meg a küldés”).
-- A Claude jelzi, ha két aktív közös szabály ellentmond egymásnak (szó szerinti idézettel mindkettőből – az app ellenőrzi).
-- Amíg az ütközés nyitott, az érintett témá(k)ban nincs önálló küldés (minden levélre szóló szabálynál minden témában).
CREATE TABLE rule_conflicts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_a       uuid NOT NULL REFERENCES reply_rules(id) ON DELETE CASCADE,
  rule_b       uuid NOT NULL REFERENCES reply_rules(id) ON DELETE CASCADE,
  version_a    int NOT NULL,
  version_b    int NOT NULL,
  quote_a      text NOT NULL,
  quote_b      text NOT NULL,
  explanation  text NOT NULL,
  categories   text[] NOT NULL,                                   -- az érintett témák (a két szabály hatóköréből)
  status       text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'megoldva', 'nem_utkozes', 'elavult')),
  source       text NOT NULL DEFAULT 'ellenorzes' CHECK (source IN ('ellenorzes', 'javaslat')),
  decision     text,                                              -- a_ki / b_ki / nem_utkozes / atirva
  decided_by   uuid REFERENCES users(id),
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (rule_a <> rule_b)
);
CREATE UNIQUE INDEX rule_conflicts_open_pair ON rule_conflicts (LEAST(rule_a, rule_b), GREATEST(rule_a, rule_b)) WHERE status = 'nyitott';
CREATE INDEX rule_conflicts_status_idx ON rule_conflicts (status);

-- a szabályjavaslat forrása (javítások) és a jelzett ütközés (a „Mit változtassak?”-ból vagy a javításokból jött javaslatnál)
ALTER TABLE reply_rules ADD COLUMN evidence jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE reply_rules ADD COLUMN conflicts jsonb NOT NULL DEFAULT '[]'::jsonb;
