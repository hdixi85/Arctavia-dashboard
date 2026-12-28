-- Dani 2026-12-27 (a tesztelő visszajelzése): 0 pont is adható (0 = játszhatatlan), és a történetes játéknál a történet is pontozható.
-- A történet pontja külön áll: a tesztpont továbbra is a 7 szempont átlaga, hogy a játékok összehasonlíthatók maradjanak.
DO $$ DECLARE c text; BEGIN
  FOREACH c IN ARRAY ARRAY['s_gameplay','s_visual','s_technical','s_vr','s_unique','s_replay','s_commercial'] LOOP
    EXECUTE format('ALTER TABLE qa_reports DROP CONSTRAINT IF EXISTS qa_reports_%s_check', c);
    EXECUTE format('ALTER TABLE qa_reports ADD CONSTRAINT qa_reports_%s_check CHECK (%I BETWEEN 0 AND 10)', c, c);
  END LOOP;
END $$;
ALTER TABLE qa_assignments ADD COLUMN has_story boolean NOT NULL DEFAULT false;
ALTER TABLE qa_reports ADD COLUMN s_story smallint CHECK (s_story BETWEEN 0 AND 10);
CREATE OR REPLACE FUNCTION qa_reports_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A tesztelői értékelés nem törölhető.'; END IF;
  IF (NEW.assignment_id, NEW.tester_id, NEW.s_gameplay, NEW.s_visual, NEW.s_technical, NEW.s_vr, NEW.s_unique, NEW.s_replay, NEW.s_commercial, NEW.s_story,
      NEW.strengths, NEW.weaknesses, NEW.bugs, NEW.suggestions, NEW.overall, NEW.device, NEW.playtime_min, NEW.build, NEW.tested_on, NEW.confirmed, NEW.critical, NEW.created_at)
     IS DISTINCT FROM
     (OLD.assignment_id, OLD.tester_id, OLD.s_gameplay, OLD.s_visual, OLD.s_technical, OLD.s_vr, OLD.s_unique, OLD.s_replay, OLD.s_commercial, OLD.s_story,
      OLD.strengths, OLD.weaknesses, OLD.bugs, OLD.suggestions, OLD.overall, OLD.device, OLD.playtime_min, OLD.build, OLD.tested_on, OLD.confirmed, OLD.critical, OLD.created_at)
  THEN RAISE EXCEPTION 'A tesztelői értékelés nem módosítható.'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
