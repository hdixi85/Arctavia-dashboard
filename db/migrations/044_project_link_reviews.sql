-- Hibajavítás (Dani, 2026-12-13): ingyenes levelezőcím (gmail.com stb.) partner domainként minden ilyen levelet „biztosra” ugyanahhoz
-- a projekthez kötött (pl. Snowball VR → METAL RAGE). A hibás domaineket a worker egyszer kitörli (src/lib/project-links.ts), és az
-- emiatt valószínűleg rosszul kapcsolt szálakat ide gyűjti. Magától semmit nem választ le: ember dönt (Marad / Leválasztom).
CREATE TABLE project_link_reviews (
  thread_id   uuid PRIMARY KEY REFERENCES mail_threads(id) ON DELETE CASCADE,
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  domain      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz,
  decided_by  uuid REFERENCES users(id),
  outcome     text CHECK (outcome IN ('marad', 'levalasztva'))
);
CREATE INDEX project_link_reviews_open ON project_link_reviews(project_id) WHERE decided_at IS NULL;
