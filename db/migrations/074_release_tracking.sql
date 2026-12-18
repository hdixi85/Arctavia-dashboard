-- Megjelenés utáni mérés (V1.8 7. és 15.): a saját és a tárgyalt játékok +7 / +30 / +90 / +365. napi értékelésszáma és (saját játéknál) eladása,
-- valamint a megjelenés előtti becslés és a tény összevetése.
-- Az értékelésszám elsősorban a napi bolti pillanatképből jön (game_metrics, a worker a mérési pontok körül készít); a régebben megjelent saját
-- Steam-játékoknál, ahol nincs pillanatkép, a Steam értékelés-listájából visszaszámoljuk (a ma is látható értékelések létrehozási ideje alapján –
-- a törölt / elrejtett értékelés nem számít). Az eladás a Steam pénzügyi letöltésből jön (steam_fin_rows) – BIZALMAS, csak admin.

CREATE TABLE release_review_history (
  game_id        uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  store          text NOT NULL CHECK (store IN ('steam')),
  appid          bigint NOT NULL,
  release_on     date NOT NULL,                         -- amire számoltunk (ha a megjelenés napja változik, újraszámolunk)
  status         text NOT NULL CHECK (status IN ('kesz', 'tul_sok', 'hiba')),
  counted        int,                                   -- ennyi értékelést néztünk végig
  summary_total  int,                                   -- a Steam összesítője a számoláskor (összevetéshez)
  milestones     jsonb NOT NULL DEFAULT '[]',           -- [{offset, day, total, positive, negative}]
  note           text NOT NULL DEFAULT '',
  counted_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, store)
);
