-- Marketing + publikálás (V1.8 12., 12.1; Dani 2026-12-22: terv „Oke”, pilot: COVR, „ott még emberi jóváhagyásokkal”).
-- Az app SEMMIT nem publikál: a jóváhagyott posztot ember teszi ki. (A 113-as számot a hibajavító szál használja.)

-- játékonkénti marketingprofil; heti csomag csak aktív profilhoz készül
CREATE TABLE marketing_profiles (
  game_id        uuid PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'uj' CHECK (status IN ('uj', 'aktiv', 'szunetel')),
  goal           text NOT NULL DEFAULT 'wishlist' CHECK (goal IN ('wishlist', 'eladas', 'visszatero', 'figyelem')),
  audience       text NOT NULL DEFAULT '',
  tone           text NOT NULL DEFAULT '',
  positioning    text NOT NULL DEFAULT '',
  usp            text NOT NULL DEFAULT '',
  languages      text[] NOT NULL DEFAULT '{en}',
  channels       text[] NOT NULL DEFAULT '{youtube,instagram,tiktok}',
  posts_per_week int NOT NULL DEFAULT 5 CHECK (posts_per_week BETWEEN 1 AND 21),
  -- [{text, source, ok}] – az AI csak javasol (ok = false); szám / állítás csak az ember által elfogadottból mehet posztba
  claims         jsonb NOT NULL DEFAULT '[]',
  avoid_terms    text[] NOT NULL DEFAULT '{}',
  embargo_until  timestamptz,
  embargo_note   text NOT NULL DEFAULT '',
  owner_id       uuid REFERENCES users(id) ON DELETE SET NULL,   -- felelős marketinges: az admin mellett ő hagyhat jóvá
  rights_ok      boolean NOT NULL DEFAULT false,                 -- publikálási jog (csak admin rögzíti)
  rights_note    text NOT NULL DEFAULT '',
  rights_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  rights_at      timestamptz,
  store_facts    jsonb,                                          -- a hivatalos bolti oldal adatai (tényforrás a Claude-nak)
  store_facts_at timestamptz,
  ai_pending     boolean NOT NULL DEFAULT false,                 -- a Claude-ra vár a profil-javaslat
  ai_note        text NOT NULL DEFAULT '',
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- naptár: ember által megerősített események (dátum posztba csak innen vagy elfogadott állításból kerülhet)
CREATE TABLE marketing_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id    uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('megjelenes', 'demo', 'frissites', 'akcio', 'esemeny', 'egyeb')),
  title      text NOT NULL,
  starts_on  date NOT NULL,
  ends_on    date CHECK (ends_on IS NULL OR ends_on >= starts_on),
  note       text NOT NULL DEFAULT '',
  public_ok  boolean NOT NULL DEFAULT false,      -- a dátum nyilvánosan kimondható-e
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_events_game ON marketing_events(game_id, starts_on);

-- felhasználható anyagok (link; a fájlt az app nem tárolja). A link nem írható át: új anyag = új sor.
CREATE TABLE marketing_assets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('video', 'kep')),
  title       text NOT NULL,
  url         text NOT NULL,
  note        text NOT NULL DEFAULT '',
  source      text NOT NULL DEFAULT 'kezi' CHECK (source IN ('kezi', 'steam')),
  media       jsonb,                              -- bolti trailernél a lejátszható változatok
  rights_ok   boolean NOT NULL DEFAULT false,
  rights_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  rights_at   timestamptz,
  archived_at timestamptz,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX marketing_assets_url ON marketing_assets(game_id, url) WHERE archived_at IS NULL;

CREATE TABLE marketing_packages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,   -- nem a profilra mutat: játék-összevonáskor bármilyen sorrendben átköthető
  week_start   date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  status       text NOT NULL DEFAULT 'claude_irja' CHECK (status IN ('claude_irja', 'jovahagyasra_var', 'jovahagyva', 'elutasitva')),
  goal         text NOT NULL DEFAULT '',
  summary      text NOT NULL DEFAULT '',          -- magyar összefoglaló az átnézőnek
  market       text NOT NULL DEFAULT '',
  learnings    text NOT NULL DEFAULT '',          -- mit mutatnak a korábbi számok (szám csak a kapott adatból)
  request_note text NOT NULL DEFAULT '',          -- kérés a Claude-nak
  status_note  text NOT NULL DEFAULT '',
  ai_error     text NOT NULL DEFAULT '',          -- az app miért dobta vissza a Claude legutóbbi változatát
  requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reminded_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX marketing_packages_week ON marketing_packages(game_id, week_start) WHERE status <> 'elutasitva';

-- jóváhagyás: csak hozzáadni lehet (változtathatatlan jegyzék + ujjlenyomat); a későbbi módosítás új sor
CREATE TABLE marketing_approvals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id    uuid NOT NULL REFERENCES marketing_packages(id) ON DELETE CASCADE,
  manifest      jsonb NOT NULL,
  manifest_hash text NOT NULL,
  item_count    int NOT NULL,
  approved_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_approvals_pkg ON marketing_approvals(package_id, approved_at);
CREATE FUNCTION marketing_approvals_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.manifest IS DISTINCT FROM OLD.manifest OR NEW.manifest_hash IS DISTINCT FROM OLD.manifest_hash OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.package_id IS DISTINCT FROM OLD.package_id OR NEW.item_count IS DISTINCT FROM OLD.item_count THEN
    RAISE EXCEPTION 'a jóváhagyási jegyzék nem módosítható';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER marketing_approvals_no_update BEFORE UPDATE ON marketing_approvals FOR EACH ROW EXECUTE FUNCTION marketing_approvals_immutable();

CREATE TABLE marketing_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id       uuid NOT NULL REFERENCES marketing_packages(id) ON DELETE CASCADE,
  channel          text NOT NULL CHECK (channel IN ('youtube', 'instagram', 'tiktok', 'reddit', 'facebook', 'x', 'discord')),
  place            text NOT NULL DEFAULT '',      -- pl. subreddit vagy a fiók neve
  language         text NOT NULL DEFAULT 'en',
  scheduled_at     timestamptz NOT NULL,
  hook             text NOT NULL DEFAULT '',
  title            text NOT NULL DEFAULT '',
  body             text NOT NULL DEFAULT '',
  cta              text NOT NULL DEFAULT '',
  hashtags         text[] NOT NULL DEFAULT '{}',
  link             text NOT NULL DEFAULT '',
  asset_id         uuid REFERENCES marketing_assets(id) ON DELETE SET NULL,
  asset_brief      text NOT NULL DEFAULT '',      -- milyen anyag kellene, ha még nincs
  summary          text NOT NULL DEFAULT '',      -- magyarul: miről szól
  status           text NOT NULL DEFAULT 'tervezet' CHECK (status IN ('tervezet', 'javitasra', 'kizarva', 'jovahagyva', 'kiteve', 'elmaradt')),
  version          int NOT NULL DEFAULT 1,
  approval_id      uuid REFERENCES marketing_approvals(id) ON DELETE SET NULL,
  approved_version int,
  fix_note         text NOT NULL DEFAULT '',      -- mit javítson a Claude
  by_ai            boolean NOT NULL DEFAULT true,
  reminded_at      timestamptz,
  post_id          uuid REFERENCES content_posts(id) ON DELETE SET NULL,
  posted_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  posted_at        timestamptz,
  updated_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_items_pkg ON marketing_items(package_id, scheduled_at);
CREATE INDEX marketing_items_due ON marketing_items(scheduled_at) WHERE status = 'jovahagyva';

-- az első játék (Dani 2026-12-22): a worker egyszer felveszi a hivatalos Steam-oldal alapján (profil vázlatként, KI – admin aktiválja)
INSERT INTO app_settings (key, value) VALUES ('marketing.pilot', '{"steamAppId": 4541330, "done": false}') ON CONFLICT (key) DO NOTHING;
