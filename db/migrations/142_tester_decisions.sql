-- Levélből lett döntés a Tesztelőnél (Dani 2026-12-29: „dontse el h erdekli e … de nem kap kulcsot se semmit”): visszakerül a kiosztásra várók közé, a csapathoz.
WITH back AS (
  UPDATE todos t SET owner_id = NULL, owner = '', status = CASE WHEN t.status IN ('folyamatban', 'review') THEN 'uj' ELSE t.status END, updated_at = now()
    FROM users u WHERE u.id = t.owner_id AND u.role = 'tesztelo' AND t.deleted_at IS NULL AND t.status NOT IN ('kesz', 'elutasitott') AND t.source NOT IN ('kezi', 'hang')
     AND (t.kind = 'dontes_elokeszites' OR t.title ~* '(^|[^[:alpha:]])(dönt|döntsd|dönts|döntés|te döntesz)')
  RETURNING t.id, u.id AS was)
INSERT INTO todo_events (todo_id, user_id, kind, from_value, to_value, note)
  SELECT id, NULL, 'felelos', was::text, NULL, 'Levélből lett döntés, a Tesztelő a levelet nem látja – visszakerült a csapathoz.' FROM back;
