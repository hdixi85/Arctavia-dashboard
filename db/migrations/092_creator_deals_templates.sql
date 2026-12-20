-- V1.8 11. + 19. + 20.: fizetett creator-együttműködések naplója (költség, hirdetésjelölés, affiliate / UTM, állapot, teljesítés)
-- és a sablonkönyvtár új céljai (embargó, utánkövetés, frissítés / DLC, köszönet) + sablonverziók.
-- Az app NEM fizet, NEM küld, NEM köt szerződést: csak napló. A költség a meglévő marketingbüdzsébe kerül (keret, 80%, admin-jóváhagyás).

CREATE TABLE creator_deals (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id            uuid NOT NULL REFERENCES creators(id) ON DELETE CASCADE,
  game_id               uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'egyeztetes' CHECK (status IN ('egyeztetes', 'megallapodva', 'teljesitve', 'elmaradt')),
  platform              text NOT NULL,                         -- hol jelenik meg (YouTube, TikTok, Twitch …)
  deliverable           text NOT NULL,                         -- mit vállalt (pl. „1 hosszú videó + 1 Shorts”)
  due_date              date,
  marketing_entry_id    uuid REFERENCES marketing_entries(id) ON DELETE SET NULL,   -- a költség tétele a marketingbüdzsében
  tracking_url          text,                                  -- affiliate- vagy UTM-link
  content_url           text,                                  -- a megjelent tartalom
  disclosure_checked_by uuid REFERENCES users(id),             -- ember nézte meg: a tartalomban látszik a hirdetésjelölés
  disclosure_checked_at timestamptz,
  delivered_at          timestamptz,
  note                  text NOT NULL DEFAULT '',
  created_by            uuid REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- teljesítettnek csak megjelent tartalommal és ellenőrzött hirdetésjelöléssel jelölhető
  CONSTRAINT creator_deals_done_check CHECK (status <> 'teljesitve' OR (content_url IS NOT NULL AND disclosure_checked_at IS NOT NULL AND delivered_at IS NOT NULL))
);
CREATE INDEX creator_deals_creator_idx ON creator_deals(creator_id, created_at DESC);
CREATE INDEX creator_deals_game_idx ON creator_deals(game_id);

-- sablonkönyvtár: V1.8 11. célok (első kapcsolat, launch preview, embargó, review key, fizetett, utánkövetés, frissítés / DLC, köszönet)
ALTER TABLE outreach_templates DROP CONSTRAINT outreach_templates_goal_check;
ALTER TABLE outreach_templates ADD CONSTRAINT outreach_templates_goal_check CHECK (goal IN
  ('bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett', 'embargo', 'utankovetes', 'frissites', 'koszonet'));
ALTER TABLE outreach_drafts DROP CONSTRAINT outreach_drafts_goal_check;
ALTER TABLE outreach_drafts ADD CONSTRAINT outreach_drafts_goal_check CHECK (goal IN
  ('bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett', 'embargo', 'utankovetes', 'frissites', 'koszonet'));
ALTER TABLE outreach_requests DROP CONSTRAINT outreach_requests_goal_check;
ALTER TABLE outreach_requests ADD CONSTRAINT outreach_requests_goal_check CHECK (goal IN
  ('bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett', 'embargo', 'utankovetes', 'frissites', 'koszonet'));

-- sablonverziók (V1.8 19.: a sablonok szerkeszthetők és verziózottak): minden mentés új verzió, a régiek visszaállíthatók
ALTER TABLE outreach_templates ADD COLUMN version int NOT NULL DEFAULT 1;
CREATE TABLE outreach_template_versions (
  template_id  uuid NOT NULL REFERENCES outreach_templates(id) ON DELETE CASCADE,
  version      int NOT NULL,
  name         text NOT NULL,
  goal         text,
  language     text NOT NULL,
  subject      text NOT NULL,
  body         text NOT NULL,
  saved_by     uuid REFERENCES users(id),
  saved_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (template_id, version)
);
-- a meglévő sablonok mostani állapota az 1. verzió
INSERT INTO outreach_template_versions (template_id, version, name, goal, language, subject, body, saved_by, saved_at)
  SELECT id, 1, name, goal, language, subject, body, created_by, updated_at FROM outreach_templates;
