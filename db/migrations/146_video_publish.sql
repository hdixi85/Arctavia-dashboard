-- Videótár, jóváhagyás, posztolás, eredmény (Dani 2026-12-29: „Igen, építsd meg a videós tervet, az R2 jó.”)
-- Posztolási szabály (Dani): „Igen, csak az általam jóváhagyott videó mehessen ki” – minden módban admin hagyja jóvá a videót.

-- feltöltött videófájl: a fájl a Cloudflare R2 tárhelyen (EU), itt csak az azonosítója
CREATE TABLE media_files (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  key          text NOT NULL UNIQUE,
  name         text NOT NULL,
  content_type text NOT NULL,
  size         bigint NOT NULL CHECK (size > 0),
  etag         text NOT NULL DEFAULT '',                  -- a tárhely ujjlenyomata: ezt hagyja jóvá az admin, és pont ezt tesszük ki
  status       text NOT NULL DEFAULT 'feltoltes' CHECK (status IN ('feltoltes', 'kesz', 'hiba', 'torolve')),
  error        text NOT NULL DEFAULT '',
  request      jsonb NOT NULL DEFAULT '{}',               -- a feltöltéskor megadott adatok; a megérkezett fájlból ezzel lesz átnézésre váró videó
  uploaded_at  timestamptz,
  delete_after timestamptz,                               -- kitétel után 90 nap
  deleted_at   timestamptz,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_files_open ON media_files(created_at) WHERE status = 'feltoltes';

ALTER TABLE marketing_videos
  ADD COLUMN file_id       uuid REFERENCES media_files(id) ON DELETE SET NULL,
  ADD COLUMN competitor_id uuid REFERENCES games(id) ON DELETE CASCADE,          -- versenytárs Steam-trailere (nyilvános bolti videó)
  ADD COLUMN human         text CHECK (human IN ('igen', 'nem')),                -- az admin döntése; ezzel mérjük, mennyire jó a Claude ítélete
  ADD COLUMN human_first   text CHECK (human_first IN ('igen', 'nem')),          -- az első döntés (a mérés alapja, később nem változik)
  ADD COLUMN human_serious boolean NOT NULL DEFAULT false,                       -- „súlyos hiba van benne” – a Claude mégis átengedte
  ADD COLUMN human_note    text NOT NULL DEFAULT '',
  ADD COLUMN human_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN human_at      timestamptz;
ALTER TABLE marketing_videos DROP CONSTRAINT marketing_videos_kind_check;
ALTER TABLE marketing_videos ADD CONSTRAINT marketing_videos_kind_check CHECK (kind IN ('regi', 'uj', 'versenytars'));
CREATE UNIQUE INDEX marketing_videos_file ON marketing_videos(file_id) WHERE file_id IS NOT NULL;
CREATE UNIQUE INDEX marketing_videos_comp ON marketing_videos(game_id, competitor_id) WHERE kind = 'versenytars';

-- a jóváhagyott videó az Anyagok között is megjelenik, így a heti csomag is használhatja
ALTER TABLE marketing_assets ADD COLUMN video_id uuid REFERENCES marketing_videos(id) ON DELETE SET NULL;
ALTER TABLE marketing_assets DROP CONSTRAINT marketing_assets_source_check;
ALTER TABLE marketing_assets ADD CONSTRAINT marketing_assets_source_check CHECK (source IN ('kezi', 'steam', 'videotar'));

-- hogyan menjenek ki a jóváhagyott videók: gomb (alap) · terv (az elfogadott heti csomag szerint maguktól) · auto (minden jóváhagyott videó magától)
ALTER TABLE marketing_profiles
  ADD COLUMN video_mode    text NOT NULL DEFAULT 'gomb' CHECK (video_mode IN ('gomb', 'terv', 'auto')),
  ADD COLUMN video_mode_at timestamptz,                                          -- csak az ezután jóváhagyott dolog mehet ki magától
  ADD COLUMN video_mode_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN video_hour    int NOT NULL DEFAULT 18 CHECK (video_hour BETWEEN 0 AND 23);

-- egy videó kitétele egy helyre
CREATE TABLE video_publications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id     uuid NOT NULL REFERENCES marketing_videos(id) ON DELETE CASCADE,
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  channel      text NOT NULL CHECK (channel IN ('youtube', 'instagram', 'tiktok', 'reddit', 'facebook', 'x', 'discord')),
  source       text NOT NULL DEFAULT 'gomb' CHECK (source IN ('gomb', 'csomag', 'auto', 'kezi')),
  item_id      uuid REFERENCES marketing_items(id) ON DELETE SET NULL,
  code         text NOT NULL UNIQUE,                      -- a bolti link egyedi jele (utm_content): ebből látszik, melyik poszt mit hozott
  title        text NOT NULL DEFAULT '',
  body         text NOT NULL DEFAULT '',
  link         text NOT NULL DEFAULT '',                  -- Steam-link a fenti jellel
  meta_link    text NOT NULL DEFAULT '',                  -- a Metánál készített rövid link (vr.meta.me/s/…)
  privacy      text NOT NULL DEFAULT 'public' CHECK (privacy IN ('public', 'unlisted')),
  etag         text NOT NULL DEFAULT '',
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  -- ellenorizni: nem tudni, kint van-e → soha nem próbálja újra magától (kétszer menne ki)
  status       text NOT NULL DEFAULT 'varakozik' CHECK (status IN ('varakozik', 'feltoltes', 'kesz', 'hiba', 'ellenorizni', 'visszavonva')),
  error        text NOT NULL DEFAULT '',
  session_enc  text NOT NULL DEFAULT '',                  -- a folyamatban lévő feltöltés címe, titkosítva
  sent_bytes   bigint NOT NULL DEFAULT 0,
  last_sent    boolean NOT NULL DEFAULT false,            -- az utolsó darabot elkezdtük küldeni: innentől kint lehet
  attempts     int NOT NULL DEFAULT 0,
  lease_until  timestamptz,
  post_id      uuid REFERENCES content_posts(id) ON DELETE SET NULL,
  external_id  text,
  url          text NOT NULL DEFAULT '',                  -- a kitett poszt linkje
  note         text NOT NULL DEFAULT '',
  checked_at   timestamptz,                               -- kitétel után egyszer visszanézzük, tényleg látszik-e
  why_status   text NOT NULL DEFAULT 'nincs' CHECK (why_status IN ('nincs', 'claude_irja', 'kesz', 'hiba')),
  why          jsonb,                                     -- „Miért ment ennyire?” (a Claude írja, az app ellenőrzi)
  why_error    text NOT NULL DEFAULT '',
  why_attempts int NOT NULL DEFAULT 0,
  why_at       timestamptz,
  approved_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz
);
CREATE UNIQUE INDEX video_publications_once ON video_publications(video_id, channel) WHERE status <> 'visszavonva';
CREATE UNIQUE INDEX video_publications_item ON video_publications(item_id) WHERE item_id IS NOT NULL AND status <> 'visszavonva';
CREATE INDEX video_publications_due ON video_publications(scheduled_at) WHERE status IN ('varakozik', 'feltoltes');
CREATE INDEX video_publications_game ON video_publications(game_id, created_at);

-- mennyi bolti látogatás / kívánságlista / vásárlás jött egy linkről (Steam UTM-riport, Meta Short Links). BIZALMAS: csak admin.
CREATE TABLE link_results (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source      text NOT NULL CHECK (source IN ('steam', 'meta')),
  code        text NOT NULL,
  visits      bigint,
  wishlists   bigint,
  purchases   bigint,
  activations bigint,
  imported_at timestamptz NOT NULL DEFAULT now(),
  imported_by uuid REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (source, code)
);
