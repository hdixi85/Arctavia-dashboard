-- Heti belső játékriport (V1.8 16. + 7.1 versenytárs-delta; Dani 2026-12-18: esti csomag 3. része, hétfő 8:30).
-- Egy hét (hétfőtől vasárnapig, Budapest) egyszer; a riport a készítéskor rögzített állapot. AI nem kell hozzá, levelet nem küld.
-- A saját eladás (BIZALMAS) külön oszlopban: csak admin kapja meg (a felület és az API sem adja ki másnak).
CREATE TABLE IF NOT EXISTS weekly_reports (
  week_start date PRIMARY KEY CHECK (extract(isodow FROM week_start) = 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  headline   text NOT NULL,
  data       jsonb NOT NULL,
  secret     jsonb NOT NULL DEFAULT '{}'
);
