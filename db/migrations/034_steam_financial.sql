-- Leírás 15.1: saját Steam-eladások automatikus napi letöltése (Steamworks IPartnerFinancialsService) – BIZALMAS, csak admin.
-- A kulcs NEM itt van: csak a szerver környezetében (STEAM_FINANCIAL_API_KEY).
-- Eljárás (Steam leírása): GetChangedDatesForPartner(highwatermark) → a visszaadott napokat teljesen újratöltjük
-- (GetDetailedSales, max_id lapozás); egy nap újbóli megjelenése nem hiba – a helyi sorokat töröljük és cseréljük.

CREATE TABLE steam_fin_dates (
  date          date PRIMARY KEY,                    -- csendes-óceáni idő szerinti nap (Steam)
  date_text     text NOT NULL,                       -- a Steam által adott formátum, változatlanul visszaküldjük
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts      int NOT NULL DEFAULT 0,
  rows          int,
  last_error    text,
  queued_at     timestamptz NOT NULL DEFAULT now(),
  loaded_at     timestamptz
);
CREATE INDEX steam_fin_dates_pending ON steam_fin_dates(queued_at) WHERE status <> 'done';

CREATE TABLE steam_fin_rows (
  id                     bigserial PRIMARY KEY,
  date                   date NOT NULL REFERENCES steam_fin_dates(date) ON DELETE CASCADE,
  row_key                text NOT NULL,              -- a Steam szerinti egyedi azonosító mezők hash-e
  partnerid              int,
  line_item_type         text,
  packageid              bigint,
  bundleid               bigint,
  appid                  bigint,
  primary_appid          bigint,
  game_item_id           int,
  package_sale_type      text,
  key_request_id         bigint,
  platform               text,
  country_code           text,
  base_price             bigint,                     -- helyi devizában, centben (Steam)
  sale_price             bigint,
  currency               text,
  combined_discount_id   int,
  gross_units_sold       int,
  gross_units_returned   int,
  gross_sales_usd        numeric(18,4),
  gross_returns_usd      numeric(18,4),
  net_tax_usd            numeric(18,4),
  gross_units_activated  int,
  net_units_sold         int,
  net_sales_usd          numeric(18,4),
  avg_sale_price_usd     numeric(18,4),
  view_grant_partnerid   int,
  revenue_share_tier     int,
  UNIQUE (date, row_key)
);
CREATE INDEX steam_fin_rows_app ON steam_fin_rows(primary_appid, date);

-- névtár a Steam válaszából (app, csomag)
CREATE TABLE steam_fin_names (
  kind  text NOT NULL CHECK (kind IN ('app', 'package', 'bundle', 'country')),
  ref   text NOT NULL,
  name  text NOT NULL,
  PRIMARY KEY (kind, ref)
);

-- futásnapló (provenance, adatfrissesség, hibák)
CREATE TABLE steam_fin_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('sync', 'check')),
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  ok            boolean,
  hw_before     text,
  hw_after      text,
  dates_queued  int NOT NULL DEFAULT 0,
  dates_loaded  int NOT NULL DEFAULT 0,
  rows_loaded   int NOT NULL DEFAULT 0,
  calls         int NOT NULL DEFAULT 0,
  error         text,
  requested_by  uuid REFERENCES users(id)
);
