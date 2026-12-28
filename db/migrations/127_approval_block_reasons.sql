-- Dani 2026-12-27 („mennyire automatikus a levelezés … 1. levélből mennyi, 2., 3.…”): ha ember hagy jóvá egy levelet, mostantól eltesszük,
-- miért nem ment ki magától (autoBlockReasons kódjai a jóváhagyás pillanatában). NULL = a mérés előtti levél (az okot nem tudjuk, és utólag nem találjuk ki);
-- üres tömb = nem volt megállapítható.
ALTER TABLE send_approvals ADD COLUMN block_reasons text[];
