-- Leírás 15.1 – saját kívánságlista-adatok napi letöltése (Steamworks GetAppWishlistReporting, ugyanaz a Financial kulcs) – BIZALMAS, csak admin.
-- A nap GMT szerinti (Steam leírása). Hiányzó érték = null, nem nulla. A lezárt napok nem változnak; a legutóbbi napot másnap újra lekérjük.

ALTER TABLE steam_fin_runs DROP CONSTRAINT IF EXISTS steam_fin_runs_kind_check;
ALTER TABLE steam_fin_runs ADD CONSTRAINT steam_fin_runs_kind_check CHECK (kind IN ('sync', 'check', 'wishlist'));

-- alkalmazásonkénti haladás (a saját eladási adatokban szereplő appid-k)
CREATE TABLE steam_wl_apps (
  appid        bigint PRIMARY KEY,
  min_date     date,                     -- app_min_date a Steamtől
  next_date    date,                     -- innen folytatjuk a letöltést
  last_error   text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE steam_wl_days (
  appid              bigint NOT NULL REFERENCES steam_wl_apps(appid) ON DELETE CASCADE,
  date               date NOT NULL,      -- GMT
  adds               int,
  deletes            int,
  purchases          int,
  gifts              int,
  adds_windows       int,
  adds_mac           int,
  adds_linux         int,
  countries          jsonb NOT NULL DEFAULT '[]',   -- [{code, name, region, adds, deletes, purchases, gifts}]
  languages          jsonb NOT NULL DEFAULT '[]',   -- [{language, name, adds, deletes, purchases, gifts}]
  loaded_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (appid, date)
);
