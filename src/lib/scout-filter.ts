import { needsProof, stageText, type StageBrief } from './ps-subs';
import { YEARS_BACK } from './studio-check-util';

/**
 * A talált (levelezés nélküli) VR-játékok szűrője (Dani 2026-12-25: „Csak olyan jatek erkezzen be aki atmegy a szuron”, „1ok”): ugyanaz az első szűrés,
 * mint a levélben kapott játékoknál (arányos pont, legalább a fele ismert, VR-határ 45). Aki átment, az az alapnézetben van; a többi „Még elemzés alatt” –
 * semmi nem tűnik el, és a szűrő döntést („Érdekel” / „Nem érdekel”) soha nem állít.
 */
/** Az arányos első szűrés a 7. szabályverziótól él; a régebbi pont `prescreen` mezője más szabály szerinti, ezért nem számít átmentnek. */
export const SCREEN_RUBRIC = 7;

/** Videó is kell (Dani 2026-12-26). A 2026-12-26 előtti pontnál nincs `proof`: ott a kártya videóforrásai döntenek, amíg az app újra nem számolja. */
const PROOF_SQL = (s: string) => `coalesce(${s}.facts->'stage'->>'proof', CASE WHEN g.trailer IS NOT NULL OR EXISTS (SELECT 1 FROM game_links gl WHERE gl.game_id = g.id AND gl.kind = 'trailer')
    OR jsonb_path_exists(coalesce(g.store_check, '{}'), '$.items[*].*.trailer ? (@ != null)') THEN 'video' ELSE 'nincs' END) <> 'nincs'`;

/** SQL-feltétel a `games g` táblára: a játék legutóbbi, levelezés nélküli pontja átment az első szűrésen. */
export const SCOUT_PASSED_SQL = `coalesce((SELECT sf.prescreen = 'atment' AND sf.rubric_version >= ${SCREEN_RUBRIC} AND ${PROOF_SQL('sf')} FROM publisher_scores sf
    WHERE sf.game_id = g.id AND sf.thread_id IS NULL ORDER BY sf.created_at DESC LIMIT 1), false)`;

/** Mikor ment át először a mostani szűrőn (a Ma „új talált játék” 7 napja innen számít: a pontozási sor hetekig is várhat, a talált dátum ezért nem jó). */
export const SCOUT_PASSED_AT_SQL = `(SELECT min(sp.created_at) FROM publisher_scores sp WHERE sp.game_id = g.id AND sp.thread_id IS NULL AND sp.prescreen = 'atment' AND sp.rubric_version >= ${SCREEN_RUBRIC} AND ${PROOF_SQL('sp')})`;

/**
 * Túl nagy stúdió (Dani 2026-12-28): ha van friss (legfeljebb két éves) hivatalos éves bevétel, az dönt; különben a becsült összes eladás.
 * Ismeretlen méretnél hamis – a hiányzó adat miatt senki nem kerül külön listába. Ugyanez a szabály a kártyán: `studioView`.
 */
export const SCOUT_BIG_SQL = `coalesce(coalesce((SELECT sc.official_revenue_usd FROM studio_checks sc WHERE sc.key = g.studio_size->>'key' AND sc.official_year >= extract(year FROM now())::int - ${YEARS_BACK}),
    CASE WHEN (g.studio_size->>'status') = 'ismert' THEN (g.studio_size->>'mid')::numeric END) >=
  coalesce((SELECT (x.value->>'usd')::numeric FROM app_settings x WHERE x.key = 'studio_size.limit'), 1000000), false)`;

/** Videó nélkül úgysem mehet át (Dani 2026-12-26), ezért a Claude-ot nem terheljük vele; ha lesz videója, magától visszakerül a sorba (Dani 2026-12-28). */
export const ASIDE_TEXT = 'Nincs videó a játékról – félretéve; ha lesz videója, magától sorra kerül';
/** score: az első szűrés pontja szövegesen – a kártyán csak a részletek között látszik, hogy egy fő pontszám legyen (Dani 2026-12-28). */
export type ScoutScreen = { state: 'atment' | 'elemzes' | 'nem_ment_at'; text: string; score?: string };
/** A kártya szövege. Pont nélkül vagy régi szabályú pontnál nem írunk számot. */
export function scoutScreen(ps: { prescreen: 'atment' | 'nem_ment_at' | 'adat_kell'; stage: StageBrief | null; rubric?: number | null } | null | undefined, opts: { aside?: boolean } = {}): ScoutScreen {
  if ((!ps || !ps.stage || (ps.rubric ?? 0) < SCREEN_RUBRIC) && opts.aside) return { state: 'elemzes', text: ASIDE_TEXT };
  if (!ps || !ps.stage || (ps.rubric ?? 0) < SCREEN_RUBRIC) return { state: 'elemzes', text: 'A pontozásra vár' };
  const t = stageText(ps.stage);
  if (ps.prescreen === 'atment') return { state: 'atment', text: '', score: t };
  if (ps.prescreen === 'nem_ment_at') return { state: 'nem_ment_at', text: 'Hiánytalan adattal sem érné el a határt', score: t };
  if (needsProof(ps.stage) && (ps.stage.prop ?? ps.stage.stageMin) >= ps.stage.threshold) return { state: 'elemzes', text: 'A pontja elég, de nincs videó a játékról', score: t };
  // arányos pont csak akkor van, ha a szükséges adatok legalább fele ismert; e nélkül a szám félrevezető lenne
  if (ps.stage.stage === 1 && (ps.stage.prop === null || ps.stage.prop === undefined)) return { state: 'elemzes', text: 'Kevés a nyilvános adat' };
  return { state: 'elemzes', text: 'Még nem érte el a határt', score: t };
}
