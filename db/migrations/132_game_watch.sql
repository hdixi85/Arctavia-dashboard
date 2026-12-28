-- Játékfigyelő (Dani 2026-12-28: „Igen” a 8. tételre): a saját játékainkról szóló nyilvános vélemények egy helyen – mit dicsérnek, mi a baj, mi változott.
-- A figyelt játékok: a marketingprofillal rendelkezők maguktól, a többi kézzel vehető fel. Semmire nem válaszol, semmit nem posztol.
CREATE TABLE game_watch (
  game_id     uuid PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  active      boolean NOT NULL DEFAULT true,
  added_by    uuid REFERENCES users(id) ON DELETE SET NULL,   -- NULL = magától (marketingprofil)
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_run_at timestamptz,                                    -- az utolsó webes említéskeresés (a Claude végzi, hetente)
  last_note   text NOT NULL DEFAULT '',
  yt_at       timestamptz,                                    -- az utolsó YouTube-keresés (hivatalos API, csak kulccsal, hetente)
  yt_note     text NOT NULL DEFAULT ''
);
CREATE TABLE game_mentions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id    uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  source     text NOT NULL CHECK (source IN ('web', 'youtube', 'kezi')),
  url        text NOT NULL DEFAULT '',
  norm_url   text,                                            -- NULL: kézi felvétel link nélkül
  place      text NOT NULL DEFAULT '',                        -- oldal / csatorna / hol olvastuk
  title      text NOT NULL DEFAULT '',
  quote      text NOT NULL DEFAULT '',                        -- szó szerinti részlet
  tone       text CHECK (tone IN ('pozitiv', 'negativ', 'vegyes', 'semleges')),
  theme      text NOT NULL DEFAULT 'egyeb',
  summary    text NOT NULL DEFAULT '',                        -- magyar, egy mondat
  verified   boolean NOT NULL DEFAULT false,                  -- az idézetet az app megtalálta az oldalon
  views      bigint,
  published_at timestamptz,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  fetched_at timestamptz NOT NULL DEFAULT now(),              -- YouTube: 30 napnál régebbi API-adat törlődik (YouTube API-szabályzat)
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  hidden_at  timestamptz,                                     -- „Nem rólunk szól”: nem jön vissza
  UNIQUE (game_id, norm_url)
);
CREATE INDEX game_mentions_game ON game_mentions(game_id, first_seen_at DESC) WHERE hidden_at IS NULL;
