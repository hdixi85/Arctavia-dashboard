import { audit } from './audit';
import { cancelCoach, requestCoach } from './coach';
import { q, q1, tx } from './db';
import { ConflictError } from './errors';
import { siblingsOf, type Advice } from './game-intel';
import { isAdmin, isQaManager, type Who } from './permissions';
import { addWorkdays, notifyUsers } from './qa';
import { assignSuggestion, DEVICE_LABEL, pickTester, qaQueue, suggestionWarnings, testerCandidates } from './qa-auto';
import { devThread, meetingRequest } from './qa-decision';
import { sendInstantly } from './qa-instant';
import { budapestDay } from './time';

/**
 * Az Asztalra vitt játék lépései (Dani 2026-12-29): Asztal → a fejlesztő többi játékának tesztje → átfogó elemzés → időpont-egyeztetés.
 * Félautomata: az app felismeri, mi jön, és előkészíti; ember egy gombbal indítja. Levelet itt semmi nem küld.
 */
type U = Who & { id: string };
const DUE_DAYS = 4;   // az Asztalon lévő játék testvére előrébb kerül a tesztelő sorában, mint a többi
export type DeskGame = { id: string; name: string; main: boolean; test: 'kesz' | 'fut' | 'kioszthato' | 'nincs_build'; tester: string | null; due: string | null; assignmentId: string | null;
  /** kiosztható: a javasolt tesztelő és határidő, és amiről szólni kell */ suggestion: { id: string; testerId: string | null; testerName: string | null; device: string; dueOn: string; warn: string | null } | null };
export type DeskSteps = { gameId: string; /** a levelezés fő játéka, ha ez nem az */ mainGame: { id: string; name: string } | null; games: DeskGame[]; waiting: number;
  analysis: 'nincs' | 'regi' | 'kesz'; threadId: string | null; meeting: 'nem_lehet' | 'kerheto' | 'keszul' | 'kesz' | 'elkuldve' | 'hiba'; /** a rövid „megkaptuk, nézzük” levél vár-e még kiküldésre */ ack: 'keszul' | 'kesz' | null };

async function gameState(id: string, name: string, main: boolean): Promise<DeskGame> {
  const a = await q1<{ id: string; tester: string; due: string; done: boolean }>(`SELECT a.id, u.name AS tester, a.due_on::text AS due, EXISTS (SELECT 1 FROM qa_reports r WHERE r.assignment_id = a.id) AS done
    FROM qa_assignments a JOIN users u ON u.id = a.tester_id WHERE a.game_id = $1 AND a.status <> 'cancelled' ORDER BY (a.status IN ('assigned', 'in_progress')) DESC, a.created_at DESC LIMIT 1`, [id]);
  const base = { id, name, main, tester: a?.tester ?? null, due: a?.due ?? null, assignmentId: a?.id ?? null, suggestion: null };
  if (a && !a.done) return { ...base, test: 'fut' };
  const s = a ? null : (await qaQueue(id))[0];
  if (!s) return { ...base, test: a ? 'kesz' : 'nincs_build' };
  // a betelt keret itt nem akadály (Dani kérésére előre vesszük), csak szólunk róla
  const cands = (await testerCandidates()).filter((c) => c.has_profile);
  const p = pickTester(cands.map((c) => ({ ...c, max_open: 999 })), s, s.devices);
  const t = p.tester ? cands.find((c) => c.id === p.tester.id) ?? null : null, device = p.tester ? p.device : '';
  return { ...base, test: 'kioszthato', suggestion: { id: s.id, testerId: t?.id ?? null, testerName: t?.name ?? null, device: device ? DEVICE_LABEL[device] ?? device : '', dueOn: addWorkdays(budapestDay(new Date()), DUE_DAYS),
    warn: !t ? (p.tester ? '' : p.why) || 'Nincs hozzá megfelelő tesztelő.' : t.open >= t.max_open ? `${t.name} most ${t.open} nyitott tesztnél tart, a beállított határ ${t.max_open}.` : null } };
}

export async function deskSteps(gameId: string): Promise<DeskSteps> {
  const g = (await q1<{ name: string }>(`SELECT name FROM games WHERE id = $1`, [gameId]))!;
  const t = await devThread(gameId);
  if (t && !t.main) {
    const m = await q1<{ id: string; name: string }>(`SELECT g.id, g.name FROM mail_threads t JOIN games g ON g.id = t.game_id WHERE t.id = $1`, [t.id]);
    if (m) return { gameId, mainGame: m, games: [], waiting: 0, analysis: 'nincs', threadId: t.id, meeting: 'nem_lehet', ack: null };
  }
  const sib = await siblingsOf(gameId);
  const games = [await gameState(gameId, g.name, true), ...(await Promise.all(sib.map((s) => gameState(s.id, s.name, false))))];
  const waiting = games.filter((x) => !x.main && (x.test === 'fut' || x.test === 'kioszthato')).length;
  const i = await q1<{ full: boolean; fresh: boolean }>(`SELECT coalesce(jsonb_array_length(advice->'games'), 0) >= $2 AS full, NOT EXISTS (SELECT 1 FROM qa_reports r WHERE r.game_id = ANY($3::uuid[]) AND r.created_at > advice_at) AS fresh
    FROM game_intel WHERE game_id = $1 AND advice IS NOT NULL`, [gameId, games.length, games.map((x) => x.id)]);
  const analysis = !i ? 'nincs' : i.full && i.fresh ? 'kesz' : 'regi';
  const d = t && await decisionRow(t.id);
  const letter = !d ? null : d.sent ? 'elkuldve' : d.coach === 'var' ? 'keszul' : d.coach === 'kesz' && d.draft ? 'kesz' : d.coach ? 'hiba' : null;
  const meeting = !t || !d ? 'nem_lehet' : d.letter_kind === 'idopont' && letter ? letter : 'kerheto';
  return { gameId, mainGame: null, games, waiting, analysis, threadId: t?.id ?? null, meeting, ack: d?.letter_kind === 'varunk' && (letter === 'keszul' || letter === 'kesz') ? letter : null };
}
const decisionRow = (threadId: string) => q1<{ id: string; letter_kind: string; coach_id: string | null; coach: string | null; draft: boolean; sent: boolean }>(
  `SELECT d.id, d.letter_kind, d.coach_request_id AS coach_id, c.status AS coach,
      EXISTS (SELECT 1 FROM drafts x JOIN draft_versions v ON v.draft_id = x.id WHERE v.coach_request_id = d.coach_request_id AND x.status = 'aktiv') AS draft,
      d.coach_request_id IS NOT NULL AND EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = d.thread_id AND m.direction = 'out' AND m.sent_at > d.created_at) AS sent
     FROM qa_decisions d LEFT JOIN coach_requests c ON c.id = d.coach_request_id WHERE d.thread_id = $1 AND d.choice = 'folytatjuk' ORDER BY d.created_at DESC LIMIT 1`, [threadId]);

/** „Kiosztom” az Asztalon: a fejlesztő másik játéka, a javasolt tesztelőnek, előrevett határidővel. */
export async function assignSibling(gameId: string, siblingId: string, u: U, force = false) {
  if (!isQaManager(u)) throw new ConflictError('FORBIDDEN', 'Tesztfeladatot Admin vagy Csapattag oszthat ki.');
  const s = (await deskSteps(gameId)).games.find((x) => x.id === siblingId && !x.main);
  if (!s?.suggestion) throw new ConflictError('STATE', 'Ezt a tesztet már kiosztották, vagy nincs hozzá build – frissítsd az oldalt.');
  if (!s.suggestion.testerId) throw new ConflictError('NO_TESTER', `${s.suggestion.warn} Oszd ki a Tesztelés oldalon.`);
  if (!force) { const warnings = await suggestionWarnings(s.suggestion.id, s.suggestion.testerId); if (warnings.length) return { warnings }; }
  const a = await assignSuggestion(s.suggestion.id, s.suggestion.testerId, u, s.suggestion.dueOn);
  return { ...a, tester: s.suggestion.testerName, instant: await sendInstantly(a.id, u).catch((e) => { console.error(e); return undefined; }) };
}

/** Időpont-egyeztető levél kérése: csak az átfogó elemzés után; ha még teszt van hátra, csak kifejezett kérésre (force). A levelet a Claude írja, ember küldi. */
export async function requestMeeting(gameId: string, u: U, o: { note?: string; force?: boolean } = {}) {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Időpontot csak Admin kérhet a fejlesztőtől.');
  const s = await deskSteps(gameId);
  if (s.mainGame) throw new ConflictError('NOT_MAIN', `Az időpontot itt kérheted: ${s.mainGame.name}.`);
  if (s.meeting === 'nem_lehet' || !s.threadId) throw new ConflictError('STATE', 'Ehhez a játékhoz nincs továbbvitt teszt vagy levelezés.');
  if (s.meeting === 'keszul' || s.meeting === 'kesz') throw new ConflictError('ALREADY', 'Az időpont-egyeztető levél már készül vagy kész.');
  if (s.meeting === 'elkuldve') throw new ConflictError('ALREADY', 'Az időpont-egyeztető levél már kiment.');
  if (s.analysis === 'nincs') throw new ConflictError('NO_ANALYSIS', 'Előbb az átfogó elemzésnek kell elkészülnie.');
  if (!o.force && (s.waiting || s.analysis !== 'kesz')) throw new ConflictError('WAITING', 'Még nincs minden kipróbálva, vagy az elemzés a legutóbbi teszt előtti.');
  const t = (await devThread(gameId))!, d = (await decisionRow(t.id))!;
  if (await q1(`SELECT 1 FROM drafts d JOIN send_approvals a ON a.draft_id = d.id JOIN send_jobs j ON j.approval_id = a.id WHERE d.thread_id = $1 AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt')`, [t.id]))
    throw new ConflictError('SENDING', 'Ebben a levelezésben épp megy ki egy levél – próbáld pár perc múlva.');
  const adv = (await q1<{ advice: Advice }>(`SELECT advice FROM game_intel WHERE game_id = $1`, [gameId]))!.advice;
  // a még el nem készült „megkaptuk” levél helyett már ez kell
  if (d.coach === 'var' && d.coach_id) await q(`UPDATE coach_requests SET status = 'visszavonva', answered_at = now() WHERE id = $1 AND status = 'var'`, [d.coach_id]);
  const tried = s.games.filter((x) => x.test === 'kesz').map((x) => x.name);
  const coach = await requestCoach(t.id, meetingRequest(tried.length ? tried : [s.games[0].name], adv.questions ?? [], t.unanswered, (o.note ?? '').slice(0, 1000)), u, { max: 9000 });
  try {
    await tx(async (c) => {
      const r = await c.query(`UPDATE qa_decisions SET letter_kind = 'idopont', coach_request_id = $2, inbound_message_id = $3, user_id = $4, created_at = now() WHERE id = $1 AND coach_request_id IS NOT DISTINCT FROM $5`, [d.id, coach, t.last_inbound_id, u.id, d.coach_id]);
      if (!r.rowCount) throw new ConflictError('ALREADY', 'Az időpontot közben már kérték – frissítsd az oldalt.');
      await c.query(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv' AND source = 'utankovetes'`, [t.id]);
      await c.query(`UPDATE mail_threads SET state = 'valaszra_var', state_overridden = false, snooze_until = NULL, no_reply_suggested = false, priority_reason = 'Kész az átfogó elemzés, időpontot egyeztetünk.',
        ai_proposal = jsonb_build_object('action', 'folytat', 'why', 'rövid hívásra kérnénk időpontot', 'humanReason', 'Időpontot kértél a fejlesztőtől – nézd át a levelet, és küldd el.', 'messageId', last_inbound_id::text, 'at', now()), updated_at = now() WHERE id = $1`, [t.id]);
      await audit({ userId: u.id, action: 'desk_meeting', entityType: 'game', entityId: gameId, details: { threadId: t.id, waiting: s.waiting, forced: !!o.force } }, c);
    });
  } catch (e) { await cancelCoach(coach, u).catch(() => undefined); throw e; }
  return { threadId: t.id };
}

/** Kész az elemzés, és minden ki van próbálva: szól annak, aki továbbvitte a játékot. */
export async function tellAnalysisReady(gameId: string): Promise<void> {
  const s = await deskSteps(gameId);
  if (s.meeting !== 'kerheto' || s.waiting || s.analysis !== 'kesz' || !s.threadId) return;
  const d = await q1<{ user_id: string | null }>(`SELECT user_id FROM qa_decisions WHERE thread_id = $1 AND choice = 'folytatjuk' ORDER BY created_at DESC LIMIT 1`, [s.threadId]);
  if (d?.user_id) await notifyUsers([d.user_id], 'Kész az átfogó elemzés', `${s.games.map((x) => x.name).join(', ')} – nézd át, és kérhetsz időpontot a fejlesztőtől.`, `/jatekok/${gameId}#lepesek`);
}

/** Ma oldal: az Asztalon lévő, továbbvitt játékok, amelyeknél most emberre vár a következő lépés. */
export async function deskTodo(): Promise<{ gameId: string; game: string; text: string }[]> {
  const rows = await q<{ id: string; name: string }>(`SELECT DISTINCT g.id, g.name FROM qa_decisions d JOIN mail_threads t ON t.id = d.thread_id AND t.hidden_at IS NULL JOIN games g ON g.id = t.game_id
     WHERE d.choice = 'folytatjuk' AND d.letter_kind <> 'idopont'
       -- a lépések bevezetése előtt továbbvitt játék is, ha az Asztalon van
       AND EXISTS (SELECT 1 FROM projects p WHERE p.kind = 'asztalon' AND p.status = 'aktiv' AND p.deleted_at IS NULL AND (p.game_id = g.id OR p.id = t.project_id)) AND g.merged_into IS NULL AND g.deleted_at IS NULL AND g.stage <> 'elutasitott' ORDER BY g.name LIMIT 20`);
  const out = [];
  for (const g of rows) {
    const s = await deskSteps(g.id), next = s.games.find((x) => x.test === 'kioszthato' && !x.main);
    if (next) out.push({ gameId: g.id, game: g.name, text: `a fejlesztő másik játéka (${next.name}) kiosztásra vár` });
    else if (!s.waiting && s.analysis === 'kesz' && s.meeting === 'kerheto') out.push({ gameId: g.id, game: g.name, text: 'kész az elemzés, kérhetsz időpontot' });
  }
  return out;
}
