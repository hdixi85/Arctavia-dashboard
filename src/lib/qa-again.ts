import { audit } from './audit';
import { q1 } from './db';
import { ConflictError } from './errors';
import { isQaManager, type Who } from './permissions';
import { cancelAssignment, createAssignment, type QaStatus } from './qa';
import { assignWarnings, deviceFor } from './qa-auto';
import { decideAfterTest } from './qa-decision';
import { sendInstantly, type InstantResult } from './qa-instant';

/**
 * „Teszt újra kiosztása” (Dani 2026-12-29: „ki kellene osztani újra … legyen is egy ilyen gomb”): egy gomb a kész vagy lezárt teszt oldalán.
 * Alapból ugyanaz a tesztelő, ugyanaz a build. A még át nem nézett teszt „újrateszt kell” lesz, az eredménye megmarad; a fejlesztőnek levél nem megy.
 */
export type AgainInput = { testerId?: string | null; dueOn?: string | null; buildUrl?: string | null; note?: string; /** a figyelmeztetéseket láttam */ force?: boolean };
export type AgainResult = { warnings: string[]; id?: string; dueOn?: string; tester?: string; instant?: InstantResult };

export async function reassignTest(assignmentId: string, i: AgainInput, by: Who & { id: string }): Promise<AgainResult> {
  if (!isQaManager(by)) throw new ConflictError('FORBIDDEN', 'Ehhez Admin vagy Csapattag jogosultság kell.');
  const a = await q1<{ game_id: string; tester_id: string; status: QaStatus; platform: string; build: string; build_url: string; brief: string; again_url: string | null; busy: string | null }>(
    `SELECT a.game_id, a.tester_id, a.status, a.platform, a.build, a.build_url, a.brief,
        (SELECT nullif(s.build_url, '') FROM qa_suggestions s WHERE s.game_id = a.game_id AND s.status = 'nyitott' ORDER BY s.created_at DESC LIMIT 1) AS again_url,
        (SELECT u.name FROM qa_assignments x JOIN users u ON u.id = x.tester_id WHERE x.game_id = a.game_id AND x.status IN ('assigned', 'in_progress') LIMIT 1) AS busy
       FROM qa_assignments a WHERE a.id = $1`, [assignmentId]);
  if (!a) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
  if (a.busy) throw new ConflictError('EXISTS', `Ezt a játékot most is teszteli valaki: ${a.busy}.`);
  const testerId = i.testerId || a.tester_id, same = testerId === a.tester_id;
  const buildUrl = i.buildUrl === undefined || i.buildUrl === null ? a.again_url ?? a.build_url : i.buildUrl.trim();
  const platform = same && a.platform ? a.platform : await deviceFor(a.game_id, testerId, buildUrl);
  const warnings = await assignWarnings({ gameId: a.game_id, testerId, platform, buildUrl });
  if (warnings.length && !i.force) return { warnings };
  const note = (i.note ?? '').trim().slice(0, 1000);
  const n = await createAssignment({ gameId: a.game_id, testerId, dueOn: i.dueOn, platform, build: buildUrl === a.build_url ? a.build : '', buildUrl, brief: note || a.brief, retestOf: assignmentId }, by);
  if (a.status === 'submitted') {
    try { await decideAfterTest(assignmentId, 'ujrateszt', note || 'Újra kiosztva.', by); }
    catch (e) { await cancelAssignment(n.id, by).catch(() => undefined); throw e; }   // közben valaki már döntött róla: ne maradjon két feladat
  }
  await audit({ userId: by.id, action: 'qa_reassigned', entityType: 'qa_assignment', entityId: n.id, details: { from: assignmentId, testerId } });
  const tester = (await q1<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [testerId]))?.name ?? '';
  // a feladat már él: ha a kiküldés közben hiba van, a worker viszi tovább
  const instant = await sendInstantly(n.id, by).catch((e) => { console.error(e); return undefined; });
  return { warnings, id: n.id, dueOn: n.dueOn, tester, instant };
}
