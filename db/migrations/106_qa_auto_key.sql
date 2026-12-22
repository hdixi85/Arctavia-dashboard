-- 8. QA – automatikus tesztkulcs-kiadás 12 órás javaslattal (Dani 2026-12-21, az állapotlista-szálon át: „amit tudsz kulcsot kapcsold be oke
-- de ezeknel 12ora legyen”; a sorrendet itt hagyta jóvá: „Igen mehet”, 2026-12-22). TUDATOS ELTÉRÉS a biztonsági szabálytól
-- („a kiadást csak Admin hagyja jóvá”): az app javasol (szabad kulcs a kulcstárból a nyitott tesztfeladathoz) → értesítés az adminoknak →
-- ha 12 órán belül nincs „Kiadás most” / „Ne add ki”, a kulcs kiadódik a kijelölt tesztelőnek (a nyers kulcs továbbra is csak neki látszik).
-- Korlátok: csak aktív tesztelő, kitöltött profillal és Slack-azonosítóval; feladatonként egy kulcs; napi felső határ (alap 10);
-- a „Háttérfolyamatok” vészleállítás és a kikapcsoló (Tesztelés → Tesztelők, csak admin) megállítja.

CREATE TABLE qa_key_proposals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id  uuid NOT NULL REFERENCES qa_assignments(id) ON DELETE CASCADE,
  key_id         uuid REFERENCES game_keys(id) ON DELETE SET NULL,
  status         text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'elfogadva', 'leallitva', 'magatol', 'elavult')),
  due_at         timestamptz NOT NULL,
  note           text NOT NULL DEFAULT '',          -- miért lett elavult / ki állította le
  decided_by     uuid REFERENCES users(id),
  decided_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX qa_key_proposals_open_uq ON qa_key_proposals(assignment_id) WHERE status = 'nyitott';
CREATE INDEX qa_key_proposals_due_idx ON qa_key_proposals(due_at) WHERE status = 'nyitott';

-- „Ne add ki” után ehhez a feladathoz nem javasol újra (kézzel továbbra is kiadható).
ALTER TABLE qa_assignments ADD COLUMN auto_key_blocked boolean NOT NULL DEFAULT false;

-- Dani kérte, hogy legyen bekapcsolva („kapcsold be”); admin kikapcsolhatja.
INSERT INTO app_settings (key, value) VALUES ('qa.auto_key', '{"enabled": true, "dailyMax": 10}')
  ON CONFLICT (key) DO NOTHING;
