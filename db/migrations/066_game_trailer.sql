-- Játékok fül (Dani 2026-12-17): minden játék kártyát kap videóval. A levelezés nélküli (pl. Steam-listáról felderített) játékoknál
-- a bolti trailert a játékhoz mentjük: {store, hls, mp4, webm, poster, page} vagy null (nincs trailer). A worker hetente újranézi.
ALTER TABLE games ADD COLUMN trailer jsonb, ADD COLUMN trailer_at timestamptz;
