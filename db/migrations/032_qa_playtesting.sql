-- 8. QA & Playtesting – D1 (Slack nélkül): Tesztelő szerep, titkosított kulcstár, kiosztás, 7 dimenziós értékelés.
-- A kulcs csak titkosítva (AES-256-GCM, src/lib/secrets.ts) tárolódik; naplóba, értesítésbe, AI-promptba soha nem kerül.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'csapattag', 'kozremukodo', 'olvaso', 'tesztelo'));
ALTER TABLE invitations DROP CONSTRAINT invitations_role_check;
ALTER TABLE invitations ADD CONSTRAINT invitations_role_check CHECK (role IN ('admin', 'csapattag', 'kozremukodo', 'olvaso', 'tesztelo'));

CREATE TABLE qa_assignments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id          uuid NOT NULL REFERENCES games(id),
  tester_id        uuid NOT NULL REFERENCES users(id),
  assigned_by      uuid REFERENCES users(id),
  status           text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'submitted', 'reviewed', 'retest_required', 'cancelled')),
  due_on           date NOT NULL,
  platform         text NOT NULL DEFAULT '',
  build            text NOT NULL DEFAULT '',
  build_url        text NOT NULL DEFAULT '',
  brief            text NOT NULL DEFAULT '',
  retest_of        uuid REFERENCES qa_assignments(id),
  key_id           uuid,                                  -- FK lent (game_keys)
  key_approved_at  timestamptz,                           -- admin gombbal jóváhagyta a kulcs kiadását
  key_approved_by  uuid REFERENCES users(id),
  started_at       timestamptz,
  submitted_at     timestamptz,
  reviewed_at      timestamptz,
  reviewed_by      uuid REFERENCES users(id),
  review_note      text NOT NULL DEFAULT '',
  reminded_on      date,                                  -- határidő-emlékeztető (naponta legfeljebb egy)
  overdue_on       date,                                  -- lejárt-jelzés (naponta legfeljebb egy)
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qa_assignments_game_idx ON qa_assignments(game_id);
CREATE INDEX qa_assignments_tester_idx ON qa_assignments(tester_id);
-- egy tesztelőnek egy játékhoz egyszerre csak egy nyitott feladata lehet
CREATE UNIQUE INDEX qa_assignments_open_uq ON qa_assignments(game_id, tester_id) WHERE status IN ('assigned', 'in_progress');

CREATE TABLE game_keys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id        uuid NOT NULL REFERENCES games(id),
  platform       text NOT NULL CHECK (platform IN ('steam', 'meta_quest', 'psvr2', 'egyeb')),
  build          text NOT NULL DEFAULT '',
  key_box        text NOT NULL,                           -- titkosított kulcs
  key_hint       text NOT NULL,                           -- csak az utolsó 4 karakter (felismeréshez)
  key_hash       text NOT NULL,                           -- HMAC (ismétlődés-szűréshez), a kulcs nem fejthető vissza belőle
  expires_on     date,
  status         text NOT NULL DEFAULT 'szabad' CHECK (status IN ('szabad', 'kiosztva', 'kiadva', 'bevaltva', 'visszavonva')),
  assignment_id  uuid UNIQUE REFERENCES qa_assignments(id),
  note           text NOT NULL DEFAULT '',
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  first_revealed_at timestamptz,
  revealed_count int NOT NULL DEFAULT 0,
  redeemed_at    timestamptz,
  revoked_at     timestamptz,
  revoked_by     uuid REFERENCES users(id),
  UNIQUE (game_id, key_hash)
);
CREATE INDEX game_keys_game_idx ON game_keys(game_id);
ALTER TABLE qa_assignments ADD CONSTRAINT qa_assignments_key_fk FOREIGN KEY (key_id) REFERENCES game_keys(id);

CREATE TABLE qa_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL UNIQUE REFERENCES qa_assignments(id),
  game_id       uuid NOT NULL REFERENCES games(id),
  tester_id     uuid NOT NULL REFERENCES users(id),
  s_gameplay    smallint NOT NULL CHECK (s_gameplay BETWEEN 1 AND 10),
  s_visual      smallint NOT NULL CHECK (s_visual BETWEEN 1 AND 10),
  s_technical   smallint NOT NULL CHECK (s_technical BETWEEN 1 AND 10),
  s_vr          smallint NOT NULL CHECK (s_vr BETWEEN 1 AND 10),
  s_unique      smallint NOT NULL CHECK (s_unique BETWEEN 1 AND 10),
  s_replay      smallint NOT NULL CHECK (s_replay BETWEEN 1 AND 10),
  s_commercial  smallint NOT NULL CHECK (s_commercial BETWEEN 1 AND 10),
  strengths     text NOT NULL DEFAULT '',
  weaknesses    text NOT NULL DEFAULT '',
  bugs          text NOT NULL DEFAULT '',
  suggestions   text NOT NULL DEFAULT '',
  overall       text NOT NULL DEFAULT '',
  device        text NOT NULL,
  playtime_min  int NOT NULL CHECK (playtime_min BETWEEN 1 AND 10000),
  build         text NOT NULL,
  tested_on     date NOT NULL,
  confirmed     boolean NOT NULL CHECK (confirmed),       -- a tesztelő megerősítette, hogy valóban játszott
  critical      boolean NOT NULL DEFAULT false,           -- kritikus stabilitási / komfortprobléma
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qa_reports_game_idx ON qa_reports(game_id);

-- Az eredeti értékelés nem írható át (csak a játék-összevonás viheti át másik játékhoz), és nem törölhető.
CREATE FUNCTION qa_reports_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A tesztelői értékelés nem törölhető.'; END IF;
  IF (NEW.assignment_id, NEW.tester_id, NEW.s_gameplay, NEW.s_visual, NEW.s_technical, NEW.s_vr, NEW.s_unique, NEW.s_replay, NEW.s_commercial,
      NEW.strengths, NEW.weaknesses, NEW.bugs, NEW.suggestions, NEW.overall, NEW.device, NEW.playtime_min, NEW.build, NEW.tested_on, NEW.confirmed, NEW.critical, NEW.created_at)
     IS DISTINCT FROM
     (OLD.assignment_id, OLD.tester_id, OLD.s_gameplay, OLD.s_visual, OLD.s_technical, OLD.s_vr, OLD.s_unique, OLD.s_replay, OLD.s_commercial,
      OLD.strengths, OLD.weaknesses, OLD.bugs, OLD.suggestions, OLD.overall, OLD.device, OLD.playtime_min, OLD.build, OLD.tested_on, OLD.confirmed, OLD.critical, OLD.created_at)
  THEN RAISE EXCEPTION 'A tesztelői értékelés nem módosítható.'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER qa_reports_immutable BEFORE UPDATE OR DELETE ON qa_reports FOR EACH ROW EXECUTE FUNCTION qa_reports_immutable();
