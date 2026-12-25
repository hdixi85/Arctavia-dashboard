-- Dani 2026-12-25: „a videók, Meta page stb. be van ágyazva a levélbe linkekkel, és nem vetted ki a videót”.
-- A levélben kapott Vimeo-linkek adatai: a névvel megadott link (vimeo.com/user123/nev) számos azonosítója, borítóképe, címe,
-- és hogy a tulajdonos engedi-e a beágyazást (ha nem: az appban borítókép + link jelenik meg, nem hibás lejátszó).
CREATE TABLE vimeo_videos (
  url         text PRIMARY KEY,                       -- a levélben lévő link (https, www és paraméterek nélkül)
  video_id    text,                                   -- számos azonosító; null = nem sikerült megtudni
  hash        text,                                   -- a nem listázott videó kulcsa (h=…), a Vimeo által közzétett lejátszó-címből
  title       text,
  poster      text,
  embeddable  boolean,                                -- null = nem tudjuk
  checked_at  timestamptz NOT NULL DEFAULT now()
);
