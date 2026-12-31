-- Húzogatós válogatás (Dani 2026-12-31): a talált creatorról hozott döntés profilonként (csatorna + profil), nem keresésenként.
-- „nem” = eldobtuk (NEM tiltólista, az Eldobottakból visszavehető); „erdekel” = megkeresés-kérés készült. A visszavont sor megmarad (előzmény).
CREATE TABLE creator_choices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel    text NOT NULL,
  norm_key   text NOT NULL,
  result_id  uuid REFERENCES influencer_results(id) ON DELETE SET NULL,
  name       text NOT NULL,
  choice     text NOT NULL CHECK (choice IN ('erdekel', 'nem')),
  game_id    uuid REFERENCES games(id) ON DELETE SET NULL,
  creator_id uuid REFERENCES creators(id) ON DELETE SET NULL,
  request_id uuid REFERENCES outreach_requests(id) ON DELETE SET NULL,
  user_id    uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at  timestamptz
);
CREATE UNIQUE INDEX creator_choices_live ON creator_choices (channel, norm_key) WHERE undone_at IS NULL;
