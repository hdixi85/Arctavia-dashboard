import { q, q1 } from './db';
import { deskTodo } from './desk-steps';
import { PATH_STAGES, type PathStage, type PathStep } from './game-path-shared';
import { ACTIVE_SQL, IN_PROJECT_SQL, INCOMING_SQL, FOUND_SQL, REJECTED_LIST_SQL, scoutWhere } from './games';
import { hasArea, isAdmin, isQaManager, type Who } from './permissions';
import { shownScore } from './ps-subs';
import { qaScore, type DimKey } from './qa-dims';

/**
 * Egy játék = egy szakasz, egy szabályból (a Játékok oldal, a játék oldala és a számok is ezt használják):
 *  Projekt: van élő projektje · Döntés: beküldött / átnézett teszt, amiről még nem döntöttünk · Teszt: teszt fut, kiosztásra vagy javított buildre vár
 *  · Érdekel: továbbvittük, de még nincs teszt · Új: minket kerestek, vagy mi találtuk és átment a szűrőn. Az elutasított egyikben sincs benne.
 */
const LAST = (col: string) => `(SELECT ${col} FROM qa_assignments la WHERE la.game_id = g.id AND la.status <> 'cancelled' ORDER BY la.created_at DESC LIMIT 1)`;
const ASKED_FIX = `EXISTS (SELECT 1 FROM qa_decisions qd WHERE qd.assignment_id = ${LAST('la.id')} AND qd.choice IN ('javitas', 'ujrateszt'))`;
export const PATH_SQL = `CASE WHEN ${IN_PROJECT_SQL} THEN 'projekt'
  WHEN ${ACTIVE_SQL} THEN CASE WHEN ${LAST('la.status')} IN ('submitted', 'reviewed') AND NOT ${ASKED_FIX} THEN 'dontes'
    WHEN ${LAST('la.status')} IS NOT NULL OR EXISTS (SELECT 1 FROM qa_suggestions qs WHERE qs.game_id = g.id AND qs.status = 'nyitott') THEN 'teszt' ELSE 'erdekel' END
  WHEN ${INCOMING_SQL} OR (${scoutWhere('atment')}) THEN 'uj'
  WHEN ${REJECTED_LIST_SQL} THEN 'elutasitott' END`;
const BASE = `g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin <> 'versenytars'`;

type Row = Record<DimKey, number> & { id: string; name: string; stage: PathStage | 'elutasitott' | null; found: boolean; developer: string; image: string | null; ps_min: string | null; ps_max: string | null;
  a_id: string | null; a_status: string | null; a_due: string | null; a_tester: string | null; a_critical: boolean | null; fix: boolean; suggested: boolean; project_id: string | null; project_kind: string | null;
  o_status: string | null; o_auto: string | null; thread_id: string | null; last_dir: string | null; last_at: string | null; draft: boolean };
export type PathItem = { id: string; name: string; developer: string; image: string | null; score: number | null; stage: PathStage; found: boolean; step: PathStep; /** a legutóbbi levelezés (csak levél-joggal) */ threadId: string | null };

const SELECT = (where: string) => `SELECT g.id, g.name, coalesce(g.developer, '') AS developer, x.stage, ${FOUND_SQL} AS found,
    coalesce((SELECT e.data->'images'->>'header' FROM game_evaluations e JOIN mail_threads et ON et.id = e.thread_id WHERE et.game_id = g.id ORDER BY e.updated_at DESC LIMIT 1), g.trailer->>'poster') AS image,
    ps.score_min AS ps_min, ps.score_max AS ps_max, a.id AS a_id, a.status AS a_status, a.due_on::text AS a_due, tu.name AS a_tester, r.critical AS a_critical,
    r.s_gameplay, r.s_visual, r.s_technical, r.s_vr, r.s_unique, r.s_replay, r.s_commercial, ${ASKED_FIX} AS fix,
    EXISTS (SELECT 1 FROM qa_suggestions qs WHERE qs.game_id = g.id AND qs.status = 'nyitott') AS suggested, p.id AS project_id, p.kind AS project_kind,
    o.status AS o_status, o.auto_send_at AS o_auto, t.id AS thread_id, m.direction AS last_dir, m.sent_at AS last_at,
    EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv') AS draft
  FROM (SELECT g.id, ${PATH_SQL} AS stage FROM games g WHERE ${BASE}) x JOIN games g ON g.id = x.id
  LEFT JOIN LATERAL (SELECT * FROM qa_assignments a0 WHERE a0.game_id = g.id AND a0.status <> 'cancelled' ORDER BY a0.created_at DESC LIMIT 1) a ON true
  LEFT JOIN users tu ON tu.id = a.tester_id LEFT JOIN qa_reports r ON r.assignment_id = a.id
  LEFT JOIN LATERAL (SELECT p0.id, p0.kind FROM projects p0 WHERE p0.deleted_at IS NULL AND p0.status = 'aktiv' AND (p0.game_id = g.id OR p0.id IN (SELECT pt.project_id FROM mail_threads pt WHERE pt.game_id = g.id AND pt.hidden_at IS NULL)) ORDER BY (p0.game_id = g.id) DESC NULLS LAST, (p0.kind = 'futo') DESC LIMIT 1) p ON true
  LEFT JOIN LATERAL (SELECT o0.status, o0.auto_send_at FROM dev_outreach o0 WHERE o0.game_id = g.id ORDER BY o0.created_at DESC LIMIT 1) o ON true
  LEFT JOIN LATERAL (SELECT t0.id, t0.last_message_id FROM mail_threads t0 WHERE t0.game_id = g.id AND t0.hidden_at IS NULL AND NOT t0.internal AND t0.category = 'normal' ORDER BY t0.last_message_at DESC NULLS LAST LIMIT 1) t ON true
  LEFT JOIN mail_messages m ON m.id = t.last_message_id
  LEFT JOIN LATERAL (SELECT s.score_min, s.score_max FROM publisher_scores s WHERE s.thread_id = t.id OR (s.thread_id IS NULL AND s.game_id = g.id) ORDER BY (s.thread_id IS NULL), s.created_at DESC LIMIT 1) ps ON true
  WHERE ${where}`;

const day = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date(s));
/** Mi a következő lépés, és kinél van – tiszta függvény, a szakaszhoz tartozó tényekből. */
export function pathStep(r: Row, u: Who, now = new Date()): PathStep {
  const staff = isQaManager(u), a = r.a_id ? `/teszteles/${r.a_id}` : undefined;
  if (r.stage === 'projekt') {
    const href = r.project_id ? `/${r.project_kind === 'futo' ? 'projektek' : 'asztalon'}/${r.project_id}` : undefined;
    if (staff && r.a_status === 'submitted') return { who: 'te', text: 'Kész a teszt: nézd meg, és döntsd el', href: a, button: 'Teszt megnyitása' };
    return { who: 'magatol', text: r.project_kind === 'futo' ? 'Futó projekt' : 'Az Asztalon, előkészítés alatt', href, button: 'Projekt megnyitása' };
  }
  if (r.stage === 'dontes') return { who: 'te', text: `Kész a teszt: ${qaScore(r)} / 100${r.a_critical ? ', kritikus hibával' : ''}. Dönts róla.`, href: a, button: 'Teszt megnyitása' };
  if (r.stage === 'teszt' && staff) {
    if (r.a_status === 'assigned' || r.a_status === 'in_progress') {
      const late = r.a_due && r.a_due < now.toISOString().slice(0, 10);
      return { who: late ? 'te' : 'tesztelo', text: late ? `${r.a_tester} tesztje késik (${day(r.a_due!)} volt a határidő)` : `${r.a_tester} teszteli${r.a_due ? `, határidő: ${day(r.a_due)}` : ''}`, href: a, button: 'Teszt megnyitása' };
    }
    if (r.fix && !(r.last_dir === 'in')) return { who: 'fejleszto', text: 'Javított buildre várunk', href: a, button: 'Teszt megnyitása' };
    if (r.a_id) return { who: 'te', text: 'Újra kell tesztelni: oszd ki', href: `${a}#ujra`, button: 'Teszt újra kiosztása' };
    return { who: 'te', text: 'Kipróbálható build jött: oszd ki tesztre', href: '/teszteles#javasolt', button: 'Teszt kiosztása' };
  }
  if (r.stage === 'uj') return { who: 'te', text: r.found ? 'Mi találtuk. Érdekel?' : 'Minket kerestek. Érdekel?' };
  if (isAdmin(u) && r.last_dir === null) {
    if (r.o_status === 'chatre_var') return { who: 'claude', text: 'A Claude írja a megkeresést' };
    if (r.o_status === 'piszkozat') {
      const h = r.o_auto ? Math.ceil((new Date(r.o_auto).getTime() - now.getTime()) / 3_600_000) : null;
      return h === null ? { who: 'te', text: 'Kész a megkereső levél, küldd el', href: '/jatekok/megkeresesek', button: 'Levél megnyitása' }
        : { who: 'magatol', text: h > 0 ? `A megkeresés kb. ${h} óra múlva magától kimegy` : 'A megkeresés hamarosan magától kimegy', href: '/jatekok/megkeresesek', button: 'Levél megnyitása' };
    }
    if (r.o_status === 'elkuldve') return { who: 'fejleszto', text: 'Megkerestük, a válaszára várunk' };
    if (r.o_status === 'visszapattant') return { who: 'te', text: 'A levél visszapattant: más cím kell', href: '/jatekok/megkeresesek', button: 'Cím javítása' };
  }
  if (hasArea(u, 'levelek') && r.thread_id && r.last_dir) {
    const href = `/levelek/${r.thread_id}`;
    if (r.last_dir === 'out') return { who: 'fejleszto', text: `A válaszára várunk ${day(r.last_at!)} óta`, href, button: 'Levelezés megnyitása' };
    return r.draft ? { who: 'te', text: 'Írt nekünk, kész a válasz', href, button: 'Válasz megnyitása' } : { who: 'claude', text: 'Írt nekünk, a Claude készíti a választ', href, button: 'Levelezés megnyitása' };
  }
  return { who: 'magatol', text: r.found ? 'Mi találtuk, érdekel minket' : 'Érdekel minket' };
}

/** Akinek nincs teszt- vagy projektjoga, annak ezek a szakaszok az „Érdekel”-be olvadnak (nem látja, min áll). */
const visible = (s: string | null, u: Who): PathStage | null => {
  if (!s || !(PATH_STAGES as readonly string[]).includes(s)) return null;
  if ((s === 'teszt' || s === 'dontes') && !isQaManager(u)) return 'erdekel';
  return s === 'projekt' && !hasArea(u, 'projektek') ? 'erdekel' : (s as PathStage);
};
export const stagesFor = (u: Who): PathStage[] => PATH_STAGES.filter((s) => visible(s, u) === s);
const item = (r: Row, u: Who): PathItem | null => {
  const stage = visible(r.stage, u);
  return stage && { id: r.id, name: r.name, developer: r.developer, image: r.image, stage, found: r.found, threadId: hasArea(u, 'levelek') ? r.thread_id : null,
    score: r.ps_min === null ? null : shownScore(Number(r.ps_min), Number(r.ps_max)), step: pathStep({ ...r, stage: stage === 'erdekel' && r.stage !== 'erdekel' ? 'erdekel' : r.stage }, u) };
};

export async function pathCounts(u: Who): Promise<Record<PathStage, number>> {
  const rows = await q<{ stage: string | null; n: number }>(`SELECT x.stage, count(*)::int AS n FROM (SELECT ${PATH_SQL} AS stage FROM games g WHERE ${BASE}) x GROUP BY 1`);
  const out = Object.fromEntries(PATH_STAGES.map((s) => [s, 0])) as Record<PathStage, number>;
  for (const r of rows) { const s = visible(r.stage, u); if (s) out[s] += r.n; }
  return out;
}
/** Egy szakasz játékai: elöl, ami rád vár; azon belül a magasabb pont, az Új szakaszban csak a pont szerint. */
export async function pathList(stage: PathStage, u: Who, limit = 60): Promise<PathItem[]> {
  const raw = PATH_STAGES.filter((s) => visible(s, u) === stage);
  const rows = await q<Row>(`${SELECT('x.stage = ANY($1)')} ORDER BY (ps.score_min + ps.score_max) DESC NULLS LAST, g.updated_at DESC LIMIT 300`, [raw]);
  const items = rows.map((r) => item(r, u)).filter((x): x is PathItem => !!x);
  if (stage === 'projekt' && isAdmin(u)) for (const t of await deskTodo().catch(() => [])) { const i = items.find((x) => x.id === t.gameId); if (i) i.step = { who: 'te', text: t.text[0].toUpperCase() + t.text.slice(1), href: `/jatekok/${t.gameId}#lepesek`, button: 'Lépések megnyitása' }; }
  return [...items.filter((i) => i.step.who === 'te'), ...items.filter((i) => i.step.who !== 'te')].slice(0, limit);
}
/** Egy játék helye és következő lépése (a játék oldalára); elutasított: külön jelölve, az úton kívüli játéknál null. */
export async function pathOf(gameId: string, u: Who): Promise<PathItem | 'elutasitott' | null> {
  const r = await q1<Row>(SELECT('g.id = $1'), [gameId]);
  if (!r) return null;
  if (r.stage === 'elutasitott') return 'elutasitott';
  const i = item(r, u);
  if (i?.stage === 'projekt' && isAdmin(u)) { const t = (await deskTodo().catch(() => [])).find((x) => x.gameId === gameId); if (t) i.step = { who: 'te', text: t.text[0].toUpperCase() + t.text.slice(1), href: '#lepesek', button: 'Lépések megnyitása' }; }
  return i;
}
