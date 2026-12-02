-- Teljes levelezési előzmény importja (E1): várólista, előzmény-határidő, belső szálak

CREATE TABLE import_queue (
  provider_thread_id text PRIMARY KEY,
  status      text NOT NULL DEFAULT 'var' CHECK (status IN ('var', 'kesz', 'kihagyva', 'hiba')),
  attempts    int  NOT NULL DEFAULT 0,
  error       text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX import_queue_status_idx ON import_queue(status, updated_at);

-- a régi levelekből importált szál: nincs hozzá automatikus tervezet, utánkövetés, projektkövetés
ALTER TABLE mail_threads ADD COLUMN imported boolean NOT NULL DEFAULT false;
-- csak a csapaton belüli levelezés (pl. Márk visszajelzése az info@-ra)
ALTER TABLE mail_threads ADD COLUMN internal boolean NOT NULL DEFAULT false;

-- „tiszta lap”: ami ennél korábbi, az előzmény (nem készül rá tervezet). 2026.12.02. 18:00 Budapest = 17:00 UTC
INSERT INTO app_settings (key, value) VALUES ('history.cutoff', '"2026-12-02T17:00:00Z"') ON CONFLICT (key) DO NOTHING;
