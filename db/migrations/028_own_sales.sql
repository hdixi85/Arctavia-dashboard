-- Leírás 15.: saját portfóliójátékok historikus havi Steam / Meta adatai (BIZALMAS – csak admin).
-- A nyers fájl változatlanul megmarad (checksummal); a normalizált havi adat verziózott: felülírás csak jóváhagyással,
-- kézi korrekció indoklással – a régi érték sosem vész el (superseded_at).

CREATE TABLE sales_imports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name     text NOT NULL,
  checksum      text NOT NULL,                       -- SHA-256 a nyers szövegről
  raw_text      text NOT NULL,                       -- a feltöltött fájl, változatlanul
  platform      text NOT NULL CHECK (platform IN ('steam', 'meta')),
  default_game  uuid REFERENCES games(id) ON DELETE SET NULL,   -- ha a fájlban nincs játék-oszlop
  mapping       jsonb NOT NULL DEFAULT '{}',         -- mező → fejléc
  decimal_sep   text NOT NULL DEFAULT '.' CHECK (decimal_sep IN ('.', ',')),
  currency      text,                                -- ha a fájlban nincs deviza-oszlop
  status        text NOT NULL DEFAULT 'elonezet' CHECK (status IN ('elonezet', 'betoltve', 'elvetve')),
  rows_total    int NOT NULL DEFAULT 0,
  rows_loaded   int NOT NULL DEFAULT 0,
  rows_error    int NOT NULL DEFAULT 0,
  rows_skipped  int NOT NULL DEFAULT 0,
  report        jsonb NOT NULL DEFAULT '{}',         -- hibák, figyelmeztetések, egyeztetés
  uploaded_by   uuid REFERENCES users(id),
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  loaded_at     timestamptz
);
-- ugyanaz a fájl kétszer nem tölthető be
CREATE UNIQUE INDEX sales_imports_checksum_loaded ON sales_imports(checksum) WHERE status = 'betoltve';

CREATE TABLE sales_monthly (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id            uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  platform           text NOT NULL CHECK (platform IN ('steam', 'meta')),
  month              date NOT NULL CHECK (extract(day FROM month) = 1),
  version            int NOT NULL DEFAULT 1,
  currency           text,
  units              int, gross numeric, net numeric, refund_units int, refund_amount numeric, list_price numeric, avg_price numeric,
  wishlist_adds      int, wishlist_deletes int, wishlist_purchases int, wishlist_balance int,
  reviews_total      int, rating numeric, ad_spend numeric, influencer_cost numeric, note text,
  import_id          uuid REFERENCES sales_imports(id),
  source_row         int,                            -- a nyers fájl sora (provenance)
  corrected_by       uuid REFERENCES users(id),
  correction_reason  text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  superseded_at      timestamptz
);
CREATE UNIQUE INDEX sales_monthly_active ON sales_monthly(game_id, platform, month) WHERE superseded_at IS NULL;
CREATE INDEX sales_monthly_game ON sales_monthly(game_id, month);
