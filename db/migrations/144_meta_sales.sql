-- Meta (Quest) saját eladások napi bontásban (Dani 2026-12-29: „csinaljuk meg ugy h 1 kattintas legyen”; a Meta engedélye Dani szerint szóbeli). BIZALMAS, csak admin.
-- Forrás: a Meta havi pénzügyi jelentése (ZIP, naponta egy CSV). A böngésző-bővítmény vagy kézi feltöltés hozza; Meta-jelszó, süti nem kerül ide.
-- Fizetési azonosítót (payment_id) szándékosan nem tárolunk.
CREATE TABLE meta_fin_days (
  company_id text NOT NULL,
  day date NOT NULL,
  timezone text,
  rows int NOT NULL,
  checksum text NOT NULL,
  loaded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, day)
);
CREATE TABLE meta_fin_rows (
  company_id text NOT NULL,
  day date NOT NULL,
  app_id text NOT NULL,
  action_type text NOT NULL,
  country text NOT NULL DEFAULT '',
  tx_count int NOT NULL,
  units int NOT NULL,
  net_usd numeric NOT NULL,
  dev_usd numeric NOT NULL,
  PRIMARY KEY (company_id, day, app_id, action_type, country),
  FOREIGN KEY (company_id, day) REFERENCES meta_fin_days (company_id, day) ON DELETE CASCADE
);
COMMENT ON COLUMN meta_fin_rows.units IS 'előjeles darab a Meta szorzóival (S +1, R −1, C −1, D 0, K +1, J 0, N −1)';
COMMENT ON COLUMN meta_fin_rows.net_usd IS 'előjeles recv_usd − tax_usd: adó nélkül, a Meta jutaléka ELŐTT (a Steam nettójával összevethető)';
COMMENT ON COLUMN meta_fin_rows.dev_usd IS 'előjeles dev_usd: amit a fejlesztő kap, a Meta jutaléka után';
CREATE INDEX meta_fin_rows_day ON meta_fin_rows (day);
-- a jelentésben csak app_id van, név nincs: ha a bolti azonosítóval nem egyezik, admin nevezi el
CREATE TABLE meta_fin_apps (app_id text PRIMARY KEY, name text NOT NULL, updated_by uuid REFERENCES users(id) ON DELETE SET NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE meta_fin_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL,
  version text,
  taught boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
CREATE TABLE meta_fin_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (source IN ('gomb', 'napi', 'kezi', 'bovitmeny')),
  status text NOT NULL CHECK (status IN ('kert', 'fut', 'kesz', 'hiba')),
  requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  days int NOT NULL DEFAULT 0,
  rows int NOT NULL DEFAULT 0,
  code text,
  message text
);
CREATE INDEX meta_fin_runs_at ON meta_fin_runs (requested_at DESC);
-- egyszerre egy kérés lehet nyitva
CREATE UNIQUE INDEX meta_fin_runs_open ON meta_fin_runs ((true)) WHERE status IN ('kert', 'fut');
