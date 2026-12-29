import { audit } from './audit';
import { q, tx } from './db';
import { ConflictError } from './errors';
import { ACCEPTED_SQL, RUNNING_STAGE } from './games';
import { isAdmin, type Who } from './permissions';
import { addEvent } from './projects';
import { fmtDate } from './time';

/**
 * Az Asztal rendezése (Dani 2026-12-29: „miért van ott 40 db”): amit régebben az app magától tett ide, és azóta senki nem döntött róla, lekerül az Asztalról.
 * Magától semmi nem mozdul: az admin látja a listát, és egy gombbal hagyja jóvá. Semmi nem törlődik: a projekt archivált lesz, a levelezések leválnak róla (így a játék újra
 * a Keresőben / Játékok között él), és visszatételkor visszakapcsolódnak.
 */
type U = Who & { id: string };
export type TidyRow = { id: string; name: string; partner: string; /** miért marad; null = visszakerülhet */ keep: string | null; /** hova kerül: a szűrőn átment (vagy tesztelt) a Játékok közé, a többi a Kereső „Minket kerestek” részébe; null = nincs játék-adatlapja, vagy már lezárt */ to: 'jatekok' | 'kereso' | null };
export type TidyView = { go: TidyRow[]; keep: TidyRow[]; back: { id: string; name: string }[] };
const MARK = 'Lekerült az Asztalról';
const DESK = `p.kind = 'asztalon' AND p.status = 'aktiv' AND p.deleted_at IS NULL`;
const THREADS = `(SELECT t.id FROM mail_threads t WHERE t.project_id = p.id)`;
/** Miért marad: emberi döntés vagy munka nyoma. Sorrend = erősség. */
const KEEP = `CASE
    WHEN EXISTS (SELECT 1 FROM ${THREADS} t WHERE (SELECT pd.decision FROM publisher_decisions pd WHERE pd.thread_id = t.id ORDER BY pd.created_at DESC LIMIT 1) = 'kell') THEN '„Kell” döntés van rá'
    WHEN EXISTS (SELECT 1 FROM qa_decisions qd WHERE qd.choice = 'folytatjuk' AND qd.thread_id IN ${THREADS}) THEN 'a teszt után továbbvittétek'
    WHEN EXISTS (SELECT 1 FROM lead_choices l WHERE l.choice = 'tovabb' AND l.status NOT IN ('visszavonva', 'sikertelen') AND l.thread_id IN ${THREADS}) THEN 'jobbra húztad'
    WHEN NOT p.auto_created THEN 'ti vettétek fel'
    WHEN EXISTS (SELECT 1 FROM finance_versions f WHERE f.project_id = p.id) THEN 'pénzügyi elemzés készült hozzá'
    WHEN EXISTS (SELECT 1 FROM todos d WHERE d.project_id = p.id AND d.done_at IS NULL AND d.deleted_at IS NULL) OR EXISTS (SELECT 1 FROM reminders r WHERE r.target_type = 'project' AND r.target_id = p.id AND r.status = 'aktiv') THEN 'nyitott feladat vagy emlékeztető van rajta'
    WHEN EXISTS (SELECT 1 FROM project_events e WHERE e.project_id = p.id AND e.user_id IS NOT NULL AND e.substantive) THEN 'dolgoztatok rajta'
  END`;
const ROWS = `SELECT p.id, p.name, coalesce(p.partner, '') AS partner, ${KEEP} AS keep,
    (SELECT CASE WHEN ${RUNNING_STAGE} AND ${ACCEPTED_SQL} THEN 'jatekok' WHEN ${RUNNING_STAGE} THEN 'kereso' END FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL
        AND (g.id = p.game_id OR g.id IN (SELECT t.game_id FROM mail_threads t WHERE t.project_id = p.id AND t.hidden_at IS NULL)) ORDER BY (g.id = p.game_id) DESC NULLS LAST LIMIT 1) AS "to"
  FROM projects p WHERE ${DESK}`;

export async function deskTidyView(): Promise<TidyView> {
  const [rows, back] = await Promise.all([q<TidyRow>(`${ROWS} ORDER BY p.name`),
    q<{ id: string; name: string }>(`SELECT p.id, p.name FROM projects p WHERE p.kind = 'asztalon' AND p.status = 'archivalt' AND p.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM project_events e WHERE e.project_id = p.id AND e.data->>'tidy' = 'vissza') ORDER BY p.name`)]);
  return { go: rows.filter((r) => !r.keep), keep: rows.filter((r) => r.keep), back };
}

/** Az admin által kijelöltek visszakerülnek. Amiről közben döntöttek, az marad. */
export async function tidyDesk(ids: string[], u: U): Promise<{ moved: number; skipped: number }> {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Az Asztalt csak Admin rendezheti.');
  return tx(async (c) => {
    await c.query(`SELECT 1 FROM projects WHERE id = ANY($1::uuid[]) FOR UPDATE`, [ids]);
    const ok = (await c.query<TidyRow>(`${ROWS} AND p.id = ANY($1::uuid[])`, [ids])).rows.filter((r) => !r.keep);
    for (const p of ok) {
      await c.query(`UPDATE projects SET status = 'archivalt', updated_at = now() WHERE id = $1`, [p.id]);
      const threads = (await c.query<{ id: string }>(`UPDATE mail_threads SET project_id = NULL WHERE project_id = $1 RETURNING id`, [p.id])).rows.map((x) => x.id);
      // user_id nélkül: a rendezés nem „munka a projekten”, különben visszatéve örökre megmaradna
      await addEvent(c, { projectId: p.id, kind: 'allapot', substantive: false, data: { tidy: 'vissza', by: u.id, threads }, text: `${MARK}: az app tette az Asztalra, és nem volt rá döntés.` });
    }
    await audit({ userId: u.id, action: 'desk_tidied', entityType: 'project', details: { moved: ok.length, asked: ids.length } }, c);
    return { moved: ok.length, skipped: new Set(ids).size - ok.length };
  });
}
/** Visszatétel az Asztalra – innentől emberi döntés, marad. */
export async function untidy(id: string, u: U): Promise<void> {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Az Asztalt csak Admin rendezheti.');
  await tx(async (c) => {
    const r = await c.query(`UPDATE projects p SET status = 'aktiv', updated_at = now() WHERE p.id = $1 AND p.kind = 'asztalon' AND p.status = 'archivalt' AND p.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM project_events e WHERE e.project_id = p.id AND e.data->>'tidy' = 'vissza')`, [id]);
    if (!r.rowCount) throw new ConflictError('STATE', 'Ez a játék már nincs a visszatehetők között – frissítsd az oldalt.');
    await c.query(`UPDATE mail_threads SET project_id = $1 WHERE project_id IS NULL AND id::text IN (SELECT jsonb_array_elements_text(z.data->'threads') FROM
      (SELECT data FROM project_events WHERE project_id = $1 AND data->>'tidy' = 'vissza' ORDER BY id DESC LIMIT 1) z)`, [id]);
    await addEvent(c, { projectId: id, userId: u.id, kind: 'allapot', text: 'Visszatéve az Asztalra.' });
  });
}

export type DeskNext = { text: string; href: string };
/** A következő lépés az Asztal kártyáin – ugyanabból az állapotból, mint a játék lépései (desk-steps.ts), de az egész listára egyszerre. */
export async function deskNext(projectIds: string[]): Promise<Record<string, DeskNext>> {
  if (!projectIds.length) return {};
  const rows = await q<{ id: string; game_id: string; run_id: string | null; tester: string | null; due: string | null; done_id: string | null; sugg: boolean; tested: boolean; went: boolean; full: boolean }>(`
    SELECT p.id, g.id AS game_id, a.id AS run_id, a.name AS tester, a.due, (SELECT s.id FROM qa_assignments s WHERE s.game_id = g.id AND s.status = 'submitted' ORDER BY s.created_at DESC LIMIT 1) AS done_id,
        EXISTS (SELECT 1 FROM qa_suggestions s WHERE s.game_id = g.id AND s.status = 'nyitott') AS sugg,
        EXISTS (SELECT 1 FROM qa_reports r WHERE r.game_id = g.id) AS tested,
        EXISTS (SELECT 1 FROM qa_decisions d WHERE d.choice = 'folytatjuk' AND d.thread_id IN (SELECT id FROM mail_threads WHERE game_id = g.id)) AS went,
        coalesce((SELECT i.advice IS NOT NULL FROM game_intel i WHERE i.game_id = g.id), false) AS full
      FROM projects p JOIN LATERAL (SELECT x.id FROM games x WHERE x.deleted_at IS NULL AND x.merged_into IS NULL AND (x.id = p.game_id OR x.id IN (SELECT t.game_id FROM mail_threads t WHERE t.project_id = p.id AND t.hidden_at IS NULL))
          ORDER BY (x.id = p.game_id) DESC NULLS LAST LIMIT 1) g ON true
      LEFT JOIN LATERAL (SELECT s.id, u.name, s.due_on::text AS due FROM qa_assignments s JOIN users u ON u.id = s.tester_id WHERE s.game_id = g.id AND s.status IN ('assigned', 'in_progress') ORDER BY s.created_at DESC LIMIT 1) a ON true
     WHERE p.id = ANY($1::uuid[])`, [projectIds]);
  const { deskSteps } = await import('./desk-steps');
  const out: Record<string, DeskNext> = {};
  for (const r of rows) {
    const game = `/jatekok/${r.game_id}`;
    if (r.done_id) out[r.id] = { text: 'kész a teszt, döntsd el, továbbviszed-e', href: `/teszteles/${r.done_id}` };
    else if (r.run_id) out[r.id] = { text: `${r.tester} teszteli, határidő ${fmtDate(r.due!)}`, href: `/teszteles/${r.run_id}` };
    else if (r.went) {
      const s = await deskSteps(r.game_id), other = s.games.find((x) => !x.main && x.test === 'kioszthato'), run = s.games.find((x) => !x.main && x.test === 'fut');
      out[r.id] = { href: `${game}#lepesek`, text: s.meeting === 'elkuldve' ? 'időpontot kértünk, a fejlesztő válaszára várunk' : s.meeting === 'kesz' ? 'kész az időpont-egyeztető levél, küldd el' : s.meeting === 'keszul' ? 'a Claude írja az időpont-egyeztető levelet'
        : other ? `oszd ki a másik játék tesztjét (${other.name})` : run ? `${run.tester} teszteli a másik játékot (${run.name})` : s.analysis === 'kesz' ? 'kész az elemzés, kérhetsz időpontot' : 'a Claude készíti az átfogó elemzést' };
    } else if (r.sugg) out[r.id] = { text: 'megvan a build, oszd ki tesztre', href: '/teszteles#javasolt' };
    else if (!r.tested) out[r.id] = { text: 'még nincs kipróbálva, build vagy kulcs kell hozzá', href: game };
  }
  return out;
}
