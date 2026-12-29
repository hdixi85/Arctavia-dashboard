-- Félretett feladat (Dani 2026-12-28: „nem tudok dönteni, mert teszt alatt van, ami megbukott, és kérünk új buildet tőle, de nem akarom, hogy addig ott legyen ez a dolog”).
-- parked_at: kézzel félretéve (új levélig vagy beküldött tesztig) · unparked_at: kézzel visszavéve – ezt az app magától többé nem teszi félre.
ALTER TABLE todos ADD COLUMN parked_at timestamptz;
ALTER TABLE todos ADD COLUMN unparked_at timestamptz;
