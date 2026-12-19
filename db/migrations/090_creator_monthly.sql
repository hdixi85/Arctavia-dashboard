-- Havi creator-összefoglaló (V1.8 16.: havi creator discovery/refresh digest; 11.: havi creatorlista-frissítés).
-- Egy hónap egyszer (az előző naptári hónap, Budapest); a riport a készítéskor rögzített állapot. AI nem kell hozzá, levelet nem küld.
-- snapshot: csatornánkénti követőszám a készítéskor – a következő havi összefoglaló ehhez méri a változást (a felület nem kapja meg).
-- A szám 090: a hibajavító szál 083-tól folytathatja a számozást ütközés nélkül (a migrate a hiányzókat sorban futtatja).
CREATE TABLE IF NOT EXISTS creator_monthly_reports (
  month      date PRIMARY KEY CHECK (extract(day FROM month) = 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  headline   text NOT NULL,
  data       jsonb NOT NULL,
  snapshot   jsonb NOT NULL DEFAULT '{}'
);
