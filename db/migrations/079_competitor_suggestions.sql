-- Leírás 7.1: „Az agent hasonló játékokat is javasolhat, de azok ne kerüljenek automatikusan a kézzel jóváhagyott listára.”
-- Kérésre (gomb a Versenytársak fülön) a chat (Claude) javasol bolti linkkel és indoklással; ember fogadja el (→ versenytárs) vagy utasítja el.
-- (A 079-es szám a sorból kimaradt; a futtató a még nem futott fájlokat név szerint futtatja, ezért a sorrend nem gond.)

CREATE TABLE competitor_suggest_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id       uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  requested_by  uuid REFERENCES users(id),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  done_at       timestamptz,
  note          text NOT NULL DEFAULT ''          -- a chat rövid megjegyzése (pl. „nem találtam megfelelőt”)
);
CREATE UNIQUE INDEX competitor_suggest_requests_open ON competitor_suggest_requests(game_id) WHERE done_at IS NULL;

CREATE TABLE competitor_suggestions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id       uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  request_id    uuid REFERENCES competitor_suggest_requests(id) ON DELETE SET NULL,
  url           text NOT NULL,
  url_key       text NOT NULL,                    -- bolt + azonosító (steam:123 / quest:456): ugyanazt kétszer nem javasolja
  name          text NOT NULL,
  reason        text NOT NULL,
  status        text NOT NULL DEFAULT 'javasolt' CHECK (status IN ('javasolt', 'elfogadva', 'elutasitva')),
  competitor_id uuid REFERENCES games(id) ON DELETE SET NULL,
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_id, url_key)
);
CREATE INDEX competitor_suggestions_open ON competitor_suggestions(game_id) WHERE status = 'javasolt';
