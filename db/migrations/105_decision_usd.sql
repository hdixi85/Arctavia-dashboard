-- 9. Végső kapu – 3. rész (Dani 2026-12-21: „3. ok mehet”; AskUserQuestion):
--  - USD a publishing-döntés alapdevizája (V1.8 10.): árfolyam-előzmény, az aktuális a legutóbbi sor; admin átírhatja.
--    Kezdőérték: a mai hivatalos árfolyam – EKB referencia-árfolyam 2026-12-21: EUR/HUF 365,40 ÷ EUR/USD 1,0707 = 341,2720 Ft/USD.
--  - 30 000 USD (az Arctaviára jutó első 12 havi profit, reális forgatókönyv) ±10% sávval: a sávban (27–33 ezer) „határon” → Dani dönt.
--  - Döntési javaslat: 30 ezer alatt 24 óra után magától CSAK „Nem kell” / „További adat”; „Kell” mindig Dani;
--    prémium, határon, ismeretlen profit, szerződés / NDA / kizárólagosság / pénzügyi feltétel → mindig Dani.

CREATE TABLE fx_rates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  base        text NOT NULL DEFAULT 'USD',
  quote       text NOT NULL DEFAULT 'HUF',
  rate        numeric(14,4) NOT NULL CHECK (rate > 0),   -- 1 USD = rate HUF
  rate_date   date NOT NULL,
  source      text NOT NULL,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fx_rates_pair_idx ON fx_rates(base, quote, created_at DESC);
INSERT INTO fx_rates (rate, rate_date, source)
  VALUES (341.2720, '2026-12-21', 'EKB referencia-árfolyam 2026-12-21 (EUR/HUF 365,40 ÷ EUR/USD 1,0707)');

CREATE TABLE publisher_proposals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id     uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  score_id      uuid REFERENCES publisher_scores(id) ON DELETE SET NULL,
  proposal      text NOT NULL CHECK (proposal IN ('kell', 'nem_kell', 'tovabbi_adat')),
  tier          text NOT NULL CHECK (tier IN ('premium', 'hataron', 'automatizalt', 'veszteseges', 'ismeretlen')),
  profit_usd    numeric,             -- reális (alap) 12 havi Arctavia-profit
  downside_usd  numeric,             -- pesszimista
  fx            jsonb NOT NULL,      -- {rate, date, source} – a javaslatnál használt árfolyam
  reasons       jsonb NOT NULL DEFAULT '[]',
  holds         text[] NOT NULL DEFAULT '{}',   -- miért Dani dönt (nincs 24 órás automatikus döntés)
  next_step     text NOT NULL DEFAULT '',
  key           text NOT NULL,       -- a javaslat ujjlenyomata (ha nem változik, a határidő sem)
  due_at        timestamptz,         -- csak ha magától mehet (24 óra)
  status        text NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'elfogadva', 'felulbiralva', 'magatol', 'elavult')),
  decision_id   uuid REFERENCES publisher_decisions(id) ON DELETE SET NULL,
  resolved_at   timestamptz,
  resolved_by   uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX publisher_proposals_open_idx ON publisher_proposals(thread_id) WHERE status = 'nyitott';
CREATE INDEX publisher_proposals_due_idx ON publisher_proposals(due_at) WHERE status = 'nyitott' AND due_at IS NOT NULL;

ALTER TABLE publisher_decisions ADD COLUMN auto boolean NOT NULL DEFAULT false;          -- magától, 24 óra után (created_by NULL)
ALTER TABLE publisher_decisions ADD COLUMN proposal_id uuid REFERENCES publisher_proposals(id) ON DELETE SET NULL;

-- a besorolást (Prémium / Automatizált) az app adja a profitból; aki kézzel választott, annál marad a kézi
ALTER TABLE mail_threads ADD COLUMN ps_profile_manual boolean NOT NULL DEFAULT false;
UPDATE mail_threads t SET ps_profile_manual = true
  WHERE EXISTS (SELECT 1 FROM audit_log a WHERE a.action = 'publisher_profile' AND a.entity_type = 'thread' AND a.entity_id = t.id::text);
