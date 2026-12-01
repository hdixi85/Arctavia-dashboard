-- 007: AI-piacelemzés projektenként (verziózva), webes keresések számlálása a költséghez

ALTER TABLE ai_calls ADD COLUMN web_searches int NOT NULL DEFAULT 0;
ALTER TABLE ai_calls ADD COLUMN project_id uuid REFERENCES projects(id) ON DELETE SET NULL;

ALTER TABLE project_events DROP CONSTRAINT IF EXISTS project_events_kind_check;
ALTER TABLE project_events ADD CONSTRAINT project_events_kind_check CHECK (kind IN (
  'letrehozva', 'jegyzet', 'allapot', 'dontes', 'level', 'teendo', 'emlekezteto', 'torolve', 'visszaallitva', 'atalakitva', 'elemzes', 'piacelemzes'));

CREATE TABLE market_analyses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version       int NOT NULL,
  status        text NOT NULL DEFAULT 'varakozik' CHECK (status IN ('varakozik', 'fut', 'kesz', 'hiba')),
  scope         text NOT NULL DEFAULT 'ismeretlen' CHECK (scope IN ('vr', 'nem_vr', 'vegyes', 'ismeretlen')),
  requested_by  uuid REFERENCES users(id),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  input         jsonb NOT NULL DEFAULT '{}',   -- a projekt mely adataiból készült (pillanatkép)
  result        jsonb,                        -- AI-rész: összefoglaló, hasonló játékok, trendek, kockázatok, pozicionálás – forrásazonosítókkal
  measurements  jsonb,                        -- közvetlenül a forrásból lekért számok (Steam, SteamCharts, vrdb) lekérési idővel
  sources       jsonb NOT NULL DEFAULT '[]',  -- [{id, title, url}] – csak a webes keresés által visszaadott URL-ek
  cost          jsonb NOT NULL DEFAULT '{}',  -- {inTok, outTok, searches, usd}
  error         text,
  UNIQUE (project_id, version)
);
-- projektenként egyszerre csak egy várakozó/futó elemzés
CREATE UNIQUE INDEX market_analyses_one_active ON market_analyses(project_id) WHERE status IN ('varakozik', 'fut');
CREATE INDEX market_analyses_queue ON market_analyses(requested_at) WHERE status = 'varakozik';
