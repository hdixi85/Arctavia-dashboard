-- V1.8 9. – Publisher Score, 2. lépés (Dani, 2026-12-15/16: „jól legyen szofisztikálva, hogy minél validabb számok jöjjenek ki”;
-- megtérülés mércéje: „az a és b keveréke” = saját eladási adatból javaslat + admin által állítható mérce).
--  - a tények (piac, megjelent játék közönsége, megtérülés, QA) adatból jönnek, a chat csak összehasonlítható játékokat és idézett állításokat ad;
--  - a fejlesztő igazolatlan állítása legfeljebb 7 pont (8+ csak független forrással);
--  - végső kapu, döntési kártya (Kell / Nem kell / További adat), emberi felülbírálás indokkal, Automation Score, prémium / automatizált profil.

ALTER TABLE publisher_scores DROP CONSTRAINT IF EXISTS publisher_scores_source_check;
ALTER TABLE publisher_scores ADD CONSTRAINT publisher_scores_source_check CHECK (source IN ('chat', 'ember', 'app'));
ALTER TABLE publisher_scores
  ADD COLUMN facts      jsonb NOT NULL DEFAULT '{}',     -- levezetés: összehasonlító játékok, saját kalibráció (BIZALMAS rész csak adminnak), forgatókönyvek
  ADD COLUMN ai_input   jsonb,                           -- a chat eredeti bemenete (az újraszámoláshoz; a régi értékelés így sosem vész el)
  ADD COLUMN overrides  jsonb NOT NULL DEFAULT '{}',     -- emberi felülbírálás szempontonként {kulcs: {rating, reason, by, at}}
  ADD COLUMN automation jsonb,                           -- Automation Score szempontjai
  ADD COLUMN automation_min numeric(5,1),
  ADD COLUMN automation_max numeric(5,1),
  ADD COLUMN profile    text NOT NULL DEFAULT 'premium' CHECK (profile IN ('premium', 'automatizalt')),
  ADD COLUMN reason     text NOT NULL DEFAULT '',        -- emberi felülbírálás / újraszámolás oka
  ADD COLUMN rescored_at timestamptz;                    -- utoljára újraszámolva, változás nélkül (a worker ne vegye elő újra)

-- összehasonlító játékok bolti adatai (Steam értékelés-API, Meta Quest: vrdb.app) – gyorsítótár, hogy ne kérdezzük feleslegesen
CREATE TABLE ps_store_cache (
  store      text NOT NULL CHECK (store IN ('steam', 'quest')),
  ext_id     text NOT NULL,
  data       jsonb,                    -- null = a bolt nem adott adatot (note-ban az ok)
  note       text NOT NULL DEFAULT '',
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store, ext_id)
);

-- levelezésenkénti kapu-adatok (ember adja meg): profil, jogok tisztázva, dokumentált „nincs üzleti adat”
ALTER TABLE mail_threads
  ADD COLUMN ps_profile        text NOT NULL DEFAULT 'premium' CHECK (ps_profile IN ('premium', 'automatizalt')),
  ADD COLUMN ps_rights_ok_at   timestamptz,
  ADD COLUMN ps_rights_ok_by   uuid REFERENCES users(id),
  ADD COLUMN ps_business_na    text NOT NULL DEFAULT '',
  ADD COLUMN ps_business_na_by uuid REFERENCES users(id);

-- döntési kártya: minden döntés új sor (napló), a pontszám és a kapu állapota pillanatképként
CREATE TABLE publisher_decisions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id    uuid NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  score_id     uuid REFERENCES publisher_scores(id) ON DELETE SET NULL,
  decision     text NOT NULL CHECK (decision IN ('kell', 'nem_kell', 'tovabbi_adat')),
  reason       text NOT NULL DEFAULT '',
  gate_status  text NOT NULL,
  against_gate boolean NOT NULL DEFAULT false,   -- a kapu nem volt kész, mégis „Kell” (felülbírálás, indokkal)
  snapshot     jsonb NOT NULL DEFAULT '{}',      -- pont, sáv, adatbizalom, profil, hiányzó kapupontok
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX publisher_decisions_thread ON publisher_decisions(thread_id, created_at DESC);
