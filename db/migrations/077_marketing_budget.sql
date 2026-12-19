-- Marketingbüdzsé (V1.8 10., Dani 2026-12-18: „B” – játékonként HAVI keret + nem kötelező portfólió-plafon az összes játékra).
-- Csak tervezés és napló: az app nem fizet, nem költ semmilyen platformon, nem küld fizetési adatot.
-- 80%-nál figyelmeztetés; a keret (vagy a plafon) túllépése csak admin jóváhagyásával kerülhet be.
CREATE TABLE marketing_budgets (
  game_id     uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  month       date NOT NULL CHECK (extract(day FROM month) = 1),
  amount_huf  numeric NOT NULL CHECK (amount_huf >= 0),
  note        text NOT NULL DEFAULT '',
  set_by      uuid REFERENCES users(id),
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, month)
);

-- egy tétel: tervezett (reserved) → lekötött (committed) → elköltött (spent); a visszatérítés (refunded) külön tétel, csökkenti a felhasználást
CREATE TABLE marketing_entries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id          uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  month            date NOT NULL CHECK (extract(day FROM month) = 1),
  status           text NOT NULL CHECK (status IN ('tervezett', 'lekotott', 'elkoltott', 'visszaterites')),
  platform         text NOT NULL,
  campaign         text NOT NULL DEFAULT '',
  partner          text NOT NULL DEFAULT '',
  amount           numeric NOT NULL CHECK (amount > 0),     -- az eredeti devizában
  currency         text NOT NULL,
  fx_rate_to_huf   numeric CHECK (fx_rate_to_huf > 0),      -- HUF-nál 1
  fx_date          date,
  amount_huf       numeric NOT NULL CHECK (amount_huf > 0),
  note             text NOT NULL DEFAULT '',
  -- túlkeret: 'nem' = kereten belül; 'var' = jóváhagyásra vár (NEM számít bele a felhasználásba); 'jovahagyva' / 'elutasitva' = admin döntött
  approval         text NOT NULL DEFAULT 'nem' CHECK (approval IN ('nem', 'var', 'jovahagyva', 'elutasitva')),
  approval_reason  text,
  approved_by      uuid REFERENCES users(id),
  approved_at      timestamptz,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  cancelled_by     uuid REFERENCES users(id),
  cancelled_at     timestamptz
);
CREATE INDEX marketing_entries_game_month ON marketing_entries(game_id, month);
CREATE INDEX marketing_entries_month ON marketing_entries(month) WHERE cancelled_at IS NULL;
