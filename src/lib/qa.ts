import { audit } from './audit';
import { q, q1, tx } from './db';
import { ConflictError } from './errors';
import { isAdmin, isQaManager, type Who } from './permissions';
import { pushToAll, pushToUsers } from './push';
import { keyHash } from './qa-key-hash';
import { decrypt, encrypt } from './secrets';
import { budapestDay } from './time';
import { budapestParts } from './tz';
import { enqueue, enqueueStatus, enqueueThread, outboxList } from './slack/outbox';
import { getSlackSettings, slackInUse } from './slack/settings';
import { mergedDraft } from './qa-thread';
import { labelOf } from './qa-thread-parse';

/**
 * 8. QA & Playtesting – D1 (app) + D2 (Slack: src/lib/slack).
 *  - Kiosztás: Admin / Csapattag (manuális). Tesztelő: Tesztelő szerepű (vagy admin/csapattag) felhasználó.
 *  - Kulcstár: csak Admin tölt fel, csatol, hagyja jóvá a kiadást (gomb) és von vissza. A kulcs titkosítva van;
 *    a teljes kulcsot csak a kijelölt tesztelő látja, a jóváhagyás után, a saját nyitott feladatánál. Naplóba,
 *    értesítésbe, AI-ba soha nem kerül (a naplóban legfeljebb az utolsó 4 karakter).
 *  - Űrlap: 7 kötelező, egész 0–10 pont (0 = játszhatatlan) + szövegek + eszköz, játékidő, build, dátum, teszt-megerősítés.
 *    Az elküldött értékelés nem módosítható (adatbázis-trigger is védi).
 *  - Több tesztelő: külön vélemények, dimenziónként medián és átlag, eltérés-jelzés.
 *  - Kritikus probléma: emberi review kötelező indoklással vagy újrateszt; nincs automatikus átengedés.
 *  - Teszt nélküli döntési szakasz: egyelőre csak figyelmeztetés (Dani döntése, 2026-12-10).
 */

import { gameOfCode } from './qa-code-hint';
import { DIMENSIONS, isPoint, qaScore, STORY, type DimKey } from './qa-dims';
export { DIMENSIONS, qaScore, type DimKey };
export const PLATFORMS = { steam: 'Steam', meta_quest: 'Meta Quest', psvr2: 'PS VR2', egyeb: 'Egyéb' } as const;
export type KeyPlatform = keyof typeof PLATFORMS;
export const QA_STATUS = { assigned: 'Kiosztva', in_progress: 'Folyamatban', submitted: 'Beküldve', reviewed: 'Átnézve', retest_required: 'Újrateszt kell', cancelled: 'Visszavonva' } as const;
export type QaStatus = keyof typeof QA_STATUS;
export const KEY_STATUS = { szabad: 'Szabad', kiosztva: 'Csatolva (jóváhagyásra vár)', kiadva: 'Kiadva', bevaltva: 'Beváltva', visszavonva: 'Visszavonva', hibas: 'Nem működik' } as const;
/** Ezekben a szakaszokban számít „végleges publishing döntésnek” – emberi teszt nélkül figyelmeztetés jár. */
export const DECISION_STAGES = ['finanszirozasi_targyalas', 'szerzodeses_targyalas', 'aktiv_egyuttmukodes'];
/** Dimenzióeltérés-jelzés: ha két tesztelő pontja között legalább ennyi a különbség. */
export const DIVERGENCE_POINTS = 4;
export const DEFAULT_DUE_WORKDAYS = 3;
const OPEN: QaStatus[] = ['assigned', 'in_progress'];

// ---------------------------------------------------------------------------------------------
// Tiszta segédfüggvények
// ---------------------------------------------------------------------------------------------
/** YYYY-MM-DD + n munkanap (szombat, vasárnap kimarad; ünnepnapot nem ismer). */
export function addWorkdays(day: string, n: number): string {
  const d = new Date(day + 'T12:00:00Z');
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);

export function normalizeKeys(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
}
const KEY_PURPOSE = 'qa-key';
/** Egy kulcs titkosítva + az utolsó 4 karakter + HMAC (ismétlődés-szűréshez) – kézi feltöltés és levélből átvétel közösen. */
export const sealKey = (key: string) => ({ box: encrypt(key, KEY_PURPOSE), hint: key.slice(-4), hash: keyHash(key) });
const today = () => budapestDay(new Date());

// ---------------------------------------------------------------------------------------------
// Értesítés (csak a jogosultaknak; kulcs soha nincs benne)
// ---------------------------------------------------------------------------------------------
export async function notifyUsers(ids: string[], title: string, body: string, url: string) {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return;
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $2, $3, $4 FROM users WHERE id = ANY($1::uuid[]) AND active`, [uniq, title, body, url]);
  await pushToUsers(uniq, { title, body, url }).catch(() => undefined);
}
export async function notifyManagers(title: string, body: string, url: string) {
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, $3 FROM users WHERE active AND role IN ('admin', 'csapattag')`, [title, body, url]);
  await pushToAll({ title, body, url }).catch(() => undefined);
}

function needManager(u: Who) { if (!isQaManager(u)) throw new ConflictError('FORBIDDEN', 'Ehhez Admin vagy Csapattag jogosultság kell.'); }
function needAdmin(u: Who) { if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'A kulcs kiadását csak Admin hagyhatja jóvá.'); }
/** Kulcstár (feltöltés, lista utolsó 4 karakterrel, csatolás, visszavonás): Admin és Csapattag (Dani döntése, 2026-12-11). A kiadás jóváhagyása csak Admin. */
function needKeyManager(u: Who) { if (!isQaManager(u)) throw new ConflictError('FORBIDDEN', 'A kulcstárat csak Admin vagy Csapattag kezelheti.'); }

// ---------------------------------------------------------------------------------------------
// Kiosztás
// ---------------------------------------------------------------------------------------------
type Actor = Who & { id: string };
export type AssignmentRow = { id: string; game_id: string; tester_id: string; assigned_by: string | null; status: QaStatus; due_on: string; platform: string; build: string;
  build_url: string; brief: string; retest_of: string | null; key_id: string | null; key_approved_at: Date | null; started_at: Date | null; submitted_at: Date | null;
  reviewed_at: Date | null; reviewed_by: string | null; review_note: string; created_at: Date; slack_ts: string | null; slack_permalink: string | null; has_story: boolean };

export async function listTesters() {
  return q<{ id: string; name: string; email: string; role: string }>(
    `SELECT id, name, email, role FROM users WHERE active AND role IN ('tesztelo', 'admin', 'csapattag') ORDER BY (role = 'tesztelo') DESC, name`);
}

export function validUrl(s: string) {
  if (!s) return true;
  try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; }
}

export type AssignInput = { gameId: string; testerId: string; dueOn?: string | null; platform?: string; build?: string; buildUrl?: string; brief?: string; retestOf?: string | null; hasStory?: boolean };
export async function createAssignment(input: AssignInput, by: Actor) {
  needManager(by);
  const r = await insertAssignment(input, by.id);
  // a „Tesztelésre javasolt” sorból is lekerül, ha az űrlapról osztják ki (2026-12-27)
  await q(`UPDATE qa_suggestions SET status = 'kiosztva', assignment_id = $2, decided_by = $3, decided_at = now() WHERE game_id = $1 AND status = 'nyitott'`, [input.gameId, r.id, by.id]);
  return r;
}

/** A kiosztás maga. byId = null: automatikus kiosztás (QA 2. rész, csak ha az admin bekapcsolta) – a jogosultságot a hívó ellenőrzi. */
export async function insertAssignment(input: AssignInput, byId: string | null, opts: { auto?: boolean; reasons?: string[] } = {}) {
  const game = await q1<{ id: string; name: string }>(`SELECT id, name FROM games WHERE id = $1 AND deleted_at IS NULL AND merged_into IS NULL`, [input.gameId]);
  if (!game) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
  const tester = await q1<{ id: string; role: string }>(`SELECT id, role FROM users WHERE id = $1 AND active`, [input.testerId]);
  if (!tester || !['tesztelo', 'admin', 'csapattag'].includes(tester.role)) throw new ConflictError('BAD_TESTER', 'A kiválasztott felhasználó nem lehet tesztelő.');
  const due = input.dueOn || addWorkdays(today(), DEFAULT_DUE_WORKDAYS);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < today()) throw new ConflictError('BAD_DUE', 'A határidő nem lehet a mai napnál korábbi.');
  if (!validUrl(input.buildUrl ?? '')) throw new ConflictError('BAD_URL', 'A build linkje csak http(s) cím lehet.');
  if (input.retestOf) {
    const prev = await q1<{ game_id: string; status: string }>(`SELECT game_id, status FROM qa_assignments WHERE id = $1`, [input.retestOf]);
    if (!prev || prev.game_id !== game.id) throw new ConflictError('BAD_RETEST', 'Az újrateszt csak ugyanahhoz a játékhoz tartozhat.');
  }
  // Újrateszt magától is (2026-12-28): ha a játék legutóbbi tesztje újratesztet kért, vagy kritikus hibával zárult, az új feladat annak az újratesztje – akkor is, ha a sima
  // „Új tesztfeladat” űrlapról vagy javaslatból osztják ki. Különben a régi kritikus teszt a jó új teszt után is zárva tartaná a tesztkaput.
  const prev = input.retestOf ? null : await q1<{ id: string; again: boolean }>(`SELECT a.id, (a.status = 'retest_required' OR (a.status = 'reviewed' AND coalesce(r.critical, false))) AS again
    FROM qa_assignments a LEFT JOIN qa_reports r ON r.assignment_id = a.id WHERE a.game_id = $1 AND a.status <> 'cancelled' ORDER BY a.created_at DESC LIMIT 1`, [game.id]);
  const retestOf = input.retestOf ?? (prev?.again ? prev.id : null);
  let id: string;
  try {
    id = (await q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, due_on, platform, build, build_url, brief, retest_of, has_story)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, coalesce($10::boolean, (SELECT has_story FROM qa_assignments WHERE id = $9), false)) RETURNING id`,
      [game.id, tester.id, byId, due, (input.platform ?? '').slice(0, 40), (input.build ?? '').slice(0, 120), (input.buildUrl ?? '').slice(0, 500), (input.brief ?? '').slice(0, 4000), retestOf, input.hasStory ?? null]))!.id;
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ConflictError('EXISTS', 'Ennek a tesztelőnek már van nyitott feladata ehhez a játékhoz.');
    throw e;
  }
  await audit({ userId: byId, action: opts.auto ? 'qa_auto_assigned' : 'qa_assigned', entityType: 'qa_assignment', entityId: id,
    details: { gameId: game.id, testerId: tester.id, due, ...(opts.auto ? { auto: true, reasons: opts.reasons ?? [] } : {}) } });
  await notifyUsers([tester.id], 'Új tesztfeladat', `${game.name} – határidő: ${due}${opts.auto ? ' (automatikus kiosztás)' : ''}`, `/teszteles/${id}`);
  // a levélből lett „Próbáld ki a játékot” feladat ezzel kész (a worker is pótolja; a kiosztást egy hiba ne akassza meg)
  await import('./task-test').then((m) => m.closeTriedTasks(game.id)).catch((e) => console.error('tesztfeladat lezárása', e));
  return { id, dueOn: due };
}

/** Következő határidő a tesztelőnél: 2 munkanappal a legutolsó nyitott feladata után (a lista határidő szerint rendez, így a sorrend is megmarad); különben az alap 3 munkanap. */
export async function nextDue(testerId: string): Promise<string> {
  const last = (await q1<{ due: string | null }>(`SELECT max(due_on)::text AS due FROM qa_assignments WHERE tester_id = $1 AND status IN ('assigned', 'in_progress')`, [testerId]))?.due;
  return last && last >= today() ? addWorkdays(last, 2) : addWorkdays(today(), DEFAULT_DUE_WORKDAYS);
}

async function loadAssignment(id: string) {
  return q1<AssignmentRow>(`SELECT * FROM qa_assignments WHERE id = $1`, [id]);
}

export async function startAssignment(id: string, u: Actor) {
  const a = await loadAssignment(id);
  if (!a || a.tester_id !== u.id) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladatod.');
  if (a.status !== 'assigned') return;
  await q(`UPDATE qa_assignments SET status = 'in_progress', started_at = now(), updated_at = now() WHERE id = $1 AND status = 'assigned'`, [id]);
  await enqueueStatus(id, 'in_progress');
}

/** Van-e pontozandó története a játéknak – nyitott feladatnál Admin / Csapattag állítja. */
export async function setStory(id: string, on: boolean, by: Actor) {
  needManager(by);
  const r = await q(`UPDATE qa_assignments SET has_story = $2, updated_at = now() WHERE id = $1 AND status IN ('assigned', 'in_progress') RETURNING id`, [id, on]);
  if (!r.length) throw new ConflictError('STATE', 'Csak nyitott feladatnál állítható.');
  await audit({ userId: by.id, action: 'qa_story_set', entityType: 'qa_assignment', entityId: id, details: { on } });
}

export async function cancelAssignment(id: string, by: Actor) {
  needManager(by);
  await tx(async (c) => {
    const a = (await c.query<AssignmentRow>(`SELECT * FROM qa_assignments WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!a) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
    if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'Csak nyitott feladat vonható vissza.');
    await c.query(`UPDATE qa_assignments SET status = 'cancelled', updated_at = now() WHERE id = $1`, [id]);
    // a még meg nem nézett kulcs újra kiosztható; a már megmutatottat nem adjuk tovább
    if (a.key_id) {
      const k = (await c.query<{ revealed_count: number; status: string }>(`SELECT revealed_count, status FROM game_keys WHERE id = $1 FOR UPDATE`, [a.key_id])).rows[0];
      if (k && k.revealed_count === 0 && (k.status === 'kiosztva' || k.status === 'kiadva')) {
        await c.query(`UPDATE game_keys SET status = 'szabad', assignment_id = NULL WHERE id = $1`, [a.key_id]);
        await c.query(`UPDATE qa_assignments SET key_id = NULL, key_approved_at = NULL, key_approved_by = NULL WHERE id = $1`, [id]);
      }
    }
    await c.query(`UPDATE qa_key_problems SET status = 'lezarva', closed_at = now() WHERE assignment_id = $1 AND status = 'nyitott'`, [id]);
    // ami még nem ment ki a Slackre, az ezután sem megy ki (2026-12-28: a leállítás feloldása után kimehetett)
    await c.query(`UPDATE slack_outbox SET status = 'skipped', last_error = 'A tesztfeladatot visszavonták.' WHERE assignment_id = $1 AND status = 'pending'`, [id]);
    await audit({ userId: by.id, action: 'qa_cancelled', entityType: 'qa_assignment', entityId: id }, c);
  });
  await enqueueStatus(id, 'cancelled');
  await import('./task-test').then((m) => m.reopenTriedTasks(id)).catch((e) => console.error('tesztfeladat újranyitása', e));
}

// ---------------------------------------------------------------------------------------------
// Kulcstár (csak Admin)
// ---------------------------------------------------------------------------------------------
export async function addKeys(input: { gameId: string; platform: KeyPlatform; build?: string; expiresOn?: string | null; keys: string }, by: Actor) {
  needKeyManager(by);
  if (!(input.platform in PLATFORMS)) throw new ConflictError('BAD_PLATFORM', 'Ismeretlen platform.');
  const game = await q1<{ id: string }>(`SELECT id FROM games WHERE id = $1 AND deleted_at IS NULL AND merged_into IS NULL`, [input.gameId]);
  if (!game) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
  const keys = normalizeKeys(input.keys);
  const lines = input.keys.split(/\r?\n/).filter((x) => x.trim()).length;   // a beillesztésen belüli ismétlődés is „már szerepelt”
  if (!keys.length) throw new ConflictError('EMPTY', 'Adj meg legalább egy kulcsot (soronként egyet).');
  if (keys.length > 200) throw new ConflictError('TOO_MANY', 'Egyszerre legfeljebb 200 kulcs tölthető fel.');
  if (keys.some((k) => k.length > 100 || /\s/.test(k))) throw new ConflictError('BAD_KEY', 'Egy sorban egy kulcs legyen, szóköz nélkül (legfeljebb 100 karakter).');
  if (input.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.expiresOn)) throw new ConflictError('BAD_DATE', 'Hibás lejárati dátum.');
  let added = 0;
  for (const k of keys) {
    const e = sealKey(k);
    const r = await q(`INSERT INTO game_keys (game_id, platform, build, key_box, key_hint, key_hash, expires_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (game_id, key_hash) DO NOTHING RETURNING id`,
      [game.id, input.platform, (input.build ?? '').slice(0, 120), e.box, e.hint, e.hash, input.expiresOn || null, by.id]);
    added += r.length;
  }
  // napló: csak darabszám, kulcs (és részlet) nélkül
  await audit({ userId: by.id, action: 'qa_keys_added', entityType: 'game', entityId: game.id, details: { added, duplicates: lines - added, platform: input.platform } });
  return { added, duplicates: lines - added };
}

export type KeyListItem = { id: string; game_id: string; game_name: string; platform: KeyPlatform; build: string; hint: string; expires_on: string | null; expired: boolean;
  status: keyof typeof KEY_STATUS; assignment_id: string | null; tester_name: string | null; revealed_count: number; source: 'kezi' | 'level'; created_at: Date };
export async function listKeys(u: Who, gameId?: string | null): Promise<KeyListItem[]> {
  needKeyManager(u);
  return q<KeyListItem>(`SELECT k.id, k.game_id, g.name AS game_name, k.platform, k.build, '••••' || k.key_hint AS hint, k.expires_on,
      (k.expires_on IS NOT NULL AND k.expires_on < $2::date) AS expired, k.status, k.assignment_id, t.name AS tester_name, k.revealed_count, k.source, k.created_at
    FROM game_keys k JOIN games g ON g.id = k.game_id LEFT JOIN qa_assignments a ON a.id = k.assignment_id LEFT JOIN users t ON t.id = a.tester_id
    WHERE ($1::uuid IS NULL OR k.game_id = $1) ORDER BY g.name, k.status = 'szabad' DESC, k.created_at`, [gameId ?? null, today()]);
}

export async function attachKey(assignmentId: string, keyId: string | null, by: Actor) {
  needKeyManager(by);
  await tx(async (c) => {
    const a = (await c.query<AssignmentRow>(`SELECT * FROM qa_assignments WHERE id = $1 FOR UPDATE`, [assignmentId])).rows[0];
    if (!a) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
    if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'Kulcs csak nyitott feladathoz csatolható.');
    if (a.key_approved_at) throw new ConflictError('APPROVED', 'A kulcs kiadása már jóvá van hagyva – előbb vond vissza a kulcsot.');
    if (keyId) {
      const k = (await c.query<{ game_id: string; status: string; expires_on: string | null }>(`SELECT game_id, status, expires_on FROM game_keys WHERE id = $1 FOR UPDATE`, [keyId])).rows[0];
      if (!k || k.game_id !== a.game_id) throw new ConflictError('BAD_KEY', 'A kulcs nem ehhez a játékhoz tartozik.');
      if (k.status !== 'szabad') throw new ConflictError('KEY_TAKEN', 'Ez a kulcs már nem szabad.');
      if (k.expires_on && k.expires_on < today()) throw new ConflictError('EXPIRED', 'Ez a kulcs lejárt.');
    }
    if (a.key_id) await c.query(`UPDATE game_keys SET status = 'szabad', assignment_id = NULL WHERE id = $1 AND status = 'kiosztva'`, [a.key_id]);
    if (keyId) await c.query(`UPDATE game_keys SET status = 'kiosztva', assignment_id = $2 WHERE id = $1`, [keyId, assignmentId]);
    await c.query(`UPDATE qa_assignments SET key_id = $2, updated_at = now() WHERE id = $1`, [assignmentId, keyId]);
    await audit({ userId: by.id, action: keyId ? 'qa_key_attached' : 'qa_key_detached', entityType: 'qa_assignment', entityId: assignmentId, details: { keyId } }, c);
  });
}

/** Admin gombbal jóváhagyja a kulcs kiadását (ez indítja a Slack-főüzenetet is, ha a Slack be van kötve). A nyitott 12 órás javaslat „elfogadva” lesz. */
export async function approveKeyRelease(assignmentId: string, by: Actor) {
  needAdmin(by);
  return releaseKey(assignmentId, by.id);
}

/**
 * A kulcs kiadása. byId = null: automatikus kiadás a 12 órás javaslat lejártakor (src/lib/qa-key-auto.ts – a feltételeket ott a hívó
 * ellenőrzi, frissen). A nyitott javaslat lezárul: emberi kiadásnál „elfogadva”, automatikusnál „magatol”.
 */
export async function releaseKey(assignmentId: string, byId: string | null, opts: { proposalId?: string } = {}) {
  const out = await tx(async (c) => {
    const a = (await c.query<AssignmentRow>(`SELECT * FROM qa_assignments WHERE id = $1 FOR UPDATE`, [assignmentId])).rows[0];
    if (!a) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
    if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'Csak nyitott feladat kulcsa adható ki.');
    if (!a.key_id) throw new ConflictError('NO_KEY', 'Előbb csatolj kulcsot a feladathoz.');
    if (a.key_approved_at) return null;   // már jóváhagyva – ismételt kattintás nem csinál semmit
    const k = (await c.query(`UPDATE game_keys SET status = 'kiadva' WHERE id = $1 AND status = 'kiosztva' RETURNING id`, [a.key_id])).rows[0];
    if (!k) throw new ConflictError('KEY_STATE', 'A kulcs állapota közben megváltozott.');
    await c.query(`UPDATE qa_assignments SET key_approved_at = now(), key_approved_by = $2, updated_at = now() WHERE id = $1`, [assignmentId, byId]);
    const closed = (await c.query<{ id: string }>(`UPDATE qa_key_proposals SET status = $2, decided_by = $3, decided_at = now()
      WHERE assignment_id = $1 AND status = 'nyitott' AND ($4::uuid IS NULL OR id = $4) RETURNING id`,
      [assignmentId, byId ? 'elfogadva' : 'magatol', byId, opts.proposalId ?? null])).rows;
    // „Nem működik a kulcs” (2026-12-27): a jelzett hiba megoldva; ha napokig várt új kulcsra, a határidő innen számít
    const pb = (await c.query<{ created_at: Date }>(`UPDATE qa_key_problems SET status = 'megoldva', closed_at = now() WHERE assignment_id = $1 AND status = 'nyitott' RETURNING created_at`, [assignmentId])).rows[0];
    if (pb && budapestDay(pb.created_at) < today()) await c.query(`UPDATE qa_assignments SET due_on = GREATEST(due_on, $2::date), reminded_on = NULL, overdue_on = NULL WHERE id = $1`,
      [assignmentId, addWorkdays(today(), DEFAULT_DUE_WORKDAYS)]);
    if (!byId && !closed.length) throw new ConflictError('NO_PROPOSAL', 'Nincs nyitott javaslat – automatikusan nem adható ki.');
    await audit({ userId: byId, action: byId ? 'qa_key_approved' : 'qa_key_auto_released', entityType: 'qa_assignment', entityId: assignmentId,
      details: byId ? (closed.length ? { proposalId: closed[0].id } : {}) : { auto: true, proposalId: closed[0].id } }, c);
    return a;
  });
  let slack = false;
  if (out) {
    const g = await q1<{ name: string }>(`SELECT name FROM games WHERE id = $1`, [out.game_id]);
    await notifyUsers([out.tester_id], 'A tesztkulcsod elérhető', `${g?.name ?? 'Játék'} – nyisd meg a feladatot az appban.`, `/teszteles/${assignmentId}`);
    // 8.1 (Dani döntése): a kulcskiadás jóváhagyása indítja a Slack-főüzenetet – feladatonként pontosan egyet (a nyers kulcs nem megy ki)
    slack = await enqueue('qa_main', assignmentId, `qa_main:${assignmentId}`, byId);
    // ha a főüzenet már a kiosztáskor kiment (2026-12-23), frissül: megjelenik rajta a „Kulcs / build lekérése” gomb
    if (!slack) await enqueueStatus(assignmentId, `kulcs:${out.key_id}`);
  }
  return { approved: !!out, slack };
}

/** Kulcs nélküli feladat (pl. nyilvános demó) Slackre küldése – Admin gombbal; ismételt kattintás nem küld újat. */
export async function postToSlack(assignmentId: string, by: Actor) {
  needAdmin(by);
  const a = await loadAssignment(assignmentId);
  if (!a) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
  if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'Csak nyitott feladat küldhető Slackre.');
  if (a.key_id && !a.key_approved_at) throw new ConflictError('NOT_APPROVED', 'A csatolt kulcs kiadását előbb hagyd jóvá – az küldi Slackre.');
  const ok = await enqueue('qa_main', assignmentId, `qa_main:${assignmentId}`, by.id);
  await audit({ userId: by.id, action: 'qa_slack_post', entityType: 'qa_assignment', entityId: assignmentId, details: { queued: ok } });
  return { queued: ok };
}

/** Kulcs visszavonása. Ha nyitott feladathoz tartozott, onnan lekerül, így másik kulcs adható helyette (2026-12-28: eddig a feladat ott ragadt). */
export async function revokeKey(keyId: string, by: Actor) {
  needKeyManager(by);
  const freed = await tx(async (c) => {
    // a feladatot zároljuk előbb – ugyanaz a sorrend, mint a csatolásnál és a kiadásnál
    const a = (await c.query<{ id: string }>(`SELECT id FROM qa_assignments WHERE key_id = $1 AND status IN ('assigned', 'in_progress') FOR UPDATE`, [keyId])).rows[0];
    const r = await c.query(`UPDATE game_keys SET status = 'visszavonva', revoked_at = now(), revoked_by = $2 WHERE id = $1 AND status NOT IN ('visszavonva', 'hibas') RETURNING id`, [keyId, by.id]);
    if (!r.rows.length) throw new ConflictError('NOT_FOUND', 'Nincs ilyen (vissza nem vont) kulcs.');
    if (a) {
      await c.query(`UPDATE game_keys SET assignment_id = NULL WHERE id = $1`, [keyId]);   // egy feladathoz egy kulcs tartozhat – különben a másik nem csatolható
      await c.query(`UPDATE qa_assignments SET key_id = NULL, key_approved_at = NULL, key_approved_by = NULL, updated_at = now() WHERE id = $1`, [a.id]);
      await c.query(`UPDATE qa_key_proposals SET status = 'elavult', note = 'A kulcsot visszavonták.', decided_by = $2, decided_at = now() WHERE assignment_id = $1 AND status = 'nyitott'`, [a.id, by.id]);
    }
    await audit({ userId: by.id, action: 'qa_key_revoked', entityType: 'game_key', entityId: keyId, details: a ? { assignmentId: a.id } : undefined }, c);
    return a?.id ?? null;
  });
  if (freed) await enqueueStatus(freed, `kulcs_vissza:${keyId}`);
  return { assignmentId: freed };
}

/** Határidő módosítása nyitott feladatnál (Admin / Csapattag); az emlékeztetők az új naphoz igazodnak. */
export async function setDue(id: string, dueOn: string, by: Actor) {
  needManager(by);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn) || Number.isNaN(Date.parse(dueOn)) || dueOn < today()) throw new ConflictError('BAD_DUE', 'A határidő nem lehet a mai napnál korábbi.');
  const r = await tx(async (c) => {
    const a = (await c.query<AssignmentRow & { game: string }>(`SELECT a.*, g.name AS game FROM qa_assignments a JOIN games g ON g.id = a.game_id WHERE a.id = $1 FOR UPDATE OF a`, [id])).rows[0];
    if (!a) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
    if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'Csak nyitott feladat határideje módosítható.');
    if (a.due_on === dueOn) return null;
    await c.query(`UPDATE qa_assignments SET due_on = $2, reminded_on = NULL, overdue_on = NULL, updated_at = now() WHERE id = $1`, [id, dueOn]);
    await audit({ userId: by.id, action: 'qa_due_changed', entityType: 'qa_assignment', entityId: id, details: { from: a.due_on, to: dueOn } }, c);
    return a;
  });
  if (!r) return;
  if (r.tester_id !== by.id) await notifyUsers([r.tester_id], 'Új határidő a teszthez', `${r.game} – az új határidő: ${dueOn}.`, `/teszteles/${id}`);
  await enqueueStatus(id, `hatarido:${dueOn}`);
}

export type Revealed = { keyId: string; key: string; platform: string; expiresOn: string | null; expired: boolean; forGame: string | null };
/** A kijelölt tesztelő megnézi a kulcsot (csak jóváhagyás után, a saját nyitott feladatánál). */
export async function revealKey(assignmentId: string, u: Actor): Promise<Revealed> {
  const r = await revealTx(assignmentId, u);
  await enqueueStatus(assignmentId, 'in_progress');
  return r;
}
async function revealTx(assignmentId: string, u: Actor): Promise<Revealed> {
  return tx(async (c) => {
    const a = (await c.query<AssignmentRow>(`SELECT * FROM qa_assignments WHERE id = $1 FOR UPDATE`, [assignmentId])).rows[0];
    if (!a || a.tester_id !== u.id) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladatod.');
    if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'A kulcs csak nyitott feladatnál látható.');
    if (!a.key_id || !a.key_approved_at) throw new ConflictError('NOT_APPROVED', 'A kulcs kiadását még nem hagyták jóvá.');
    const k = (await c.query<{ key_box: string; status: string; platform: string; expires_on: string | null; body: string | null }>(`SELECT k.key_box, k.status, k.platform, k.expires_on, m.body_text AS body
      FROM game_keys k LEFT JOIN mail_messages m ON m.id = k.source_message_id WHERE k.id = $1 FOR UPDATE OF k`, [a.key_id])).rows[0];
    if (!k || (k.status !== 'kiadva' && k.status !== 'bevaltva')) throw new ConflictError('REVOKED', 'Ezt a kulcsot visszavonták – szólj az adminnak.');
    await c.query(`UPDATE game_keys SET revealed_count = revealed_count + 1, first_revealed_at = coalesce(first_revealed_at, now()) WHERE id = $1`, [a.key_id]);
    if (a.status === 'assigned') await c.query(`UPDATE qa_assignments SET status = 'in_progress', started_at = now(), updated_at = now() WHERE id = $1`, [assignmentId]);
    await audit({ userId: u.id, action: 'qa_key_revealed', entityType: 'qa_assignment', entityId: assignmentId }, c);   // a kulcs nem kerül a naplóba
    const key = decrypt(k.key_box, KEY_PURPOSE);
    return { keyId: a.key_id, key, forGame: k.body ? gameOfCode(k.body, key) : null, platform: k.platform, expiresOn: k.expires_on, expired: !!k.expires_on && k.expires_on < today() };
  });
}

export async function markRedeemed(assignmentId: string, u: Actor) {
  const a = await loadAssignment(assignmentId);
  if (!a || a.tester_id !== u.id || !a.key_id) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladatod.');
  await q(`UPDATE game_keys SET status = 'bevaltva', redeemed_at = now() WHERE id = $1 AND status = 'kiadva'`, [a.key_id]);
}

// ---------------------------------------------------------------------------------------------
// Értékelés
// ---------------------------------------------------------------------------------------------
export type ReportInput = Record<DimKey, number> & { s_story?: number | null; strengths: string; weaknesses: string; bugs: string; suggestions: string; overall: string;
  device: string; playtimeMin: number; build: string; testedOn: string; confirmed: boolean; critical: boolean };

export function reportProblems(r: ReportInput, opts: { story?: boolean } = {}): string[] {
  const out: string[] = [];
  for (const d of DIMENSIONS) {
    if (!isPoint(r[d.key])) out.push(`${d.label}: egész pont 0 és 10 között kötelező.`);
  }
  if (opts.story && !isPoint(r.s_story)) out.push(`${STORY.label}: egész pont 0 és 10 között kötelező.`);
  if (!r.device?.trim()) out.push('Add meg az eszközt (pl. Quest 3).');
  if (!Number.isInteger(r.playtimeMin) || r.playtimeMin < 1 || r.playtimeMin > 10000) out.push('A játékidő percben, 1 és 10000 között.');
  if (!r.build?.trim()) out.push('Add meg a tesztelt build verzióját.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.testedOn ?? '') || r.testedOn > today()) out.push('A teszt dátuma nem lehet jövőbeli.');
  if (!r.overall?.trim()) out.push('Írj rövid összbenyomást.');
  if (r.critical && !r.bugs?.trim()) out.push('Kritikus problémánál írd le a hibát (reprodukálható lépésekkel).');
  if (r.confirmed !== true) out.push('Erősítsd meg, hogy ténylegesen játszottál a játékkal.');
  return out;
}

export async function submitReport(assignmentId: string, u: Actor, r: ReportInput, opts: { source?: 'app' | 'slack' } = {}) {
  const problems = reportProblems(r, { story: !!(await loadAssignment(assignmentId))?.has_story });
  if (problems.length) throw new ConflictError('INVALID', problems.join(' '));
  const out = await tx(async (c) => {
    const a = (await c.query<AssignmentRow>(`SELECT * FROM qa_assignments WHERE id = $1 FOR UPDATE`, [assignmentId])).rows[0];
    if (!a || a.tester_id !== u.id) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladatod.');
    if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'Ezt a feladatot már beküldted vagy lezárták.');
    const t = (s: string, n = 4000) => (s ?? '').trim().slice(0, n);
    await c.query(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial,
        strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical, source, s_story)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,true,$20,$21,$22)`,
      [a.id, a.game_id, u.id, r.s_gameplay, r.s_visual, r.s_technical, r.s_vr, r.s_unique, r.s_replay, r.s_commercial,
        t(r.strengths), t(r.weaknesses), t(r.bugs), t(r.suggestions), t(r.overall), t(r.device, 120), r.playtimeMin, t(r.build, 120), r.testedOn, !!r.critical, opts.source ?? 'app', a.has_story ? r.s_story : null]);
    await c.query(`DELETE FROM qa_report_drafts WHERE assignment_id = $1`, [a.id]);
    await c.query(`UPDATE qa_key_problems SET status = 'lezarva', closed_at = now() WHERE assignment_id = $1 AND status = 'nyitott'`, [a.id]);
    await c.query(`UPDATE qa_assignments SET status = 'submitted', submitted_at = now(), started_at = coalesce(started_at, now()), updated_at = now() WHERE id = $1`, [a.id]);
    await audit({ userId: u.id, action: 'qa_submitted', entityType: 'qa_assignment', entityId: a.id, details: { critical: !!r.critical } }, c);
    return a;
  });
  const g = await q1<{ name: string }>(`SELECT name FROM games WHERE id = $1`, [out.game_id]);
  // ugyanabba a Slack-threadbe rövid visszaigazolás + a főüzenet státusza (ha a feladat Slacken is fut)
  await enqueueThread('qa_confirmation', assignmentId, `qa_confirmation:${assignmentId}`);
  await enqueueStatus(assignmentId, 'submitted');
  await notifyManagers(r.critical ? '⚠ Kritikus hiba a játéktesztben' : 'Új játékteszt-értékelés', `${g?.name ?? 'Játék'} – ${r.critical ? 'emberi átnézés és valószínűleg újrateszt kell' : 'átnézésre vár'}`, `/teszteles/${assignmentId}`);
}

export async function reviewAssignment(assignmentId: string, by: Actor, outcome: 'reviewed' | 'retest_required', note: string) {
  needManager(by);
  const n = (note ?? '').trim();
  await tx(async (c) => {
    const a = (await c.query<AssignmentRow>(`SELECT * FROM qa_assignments WHERE id = $1 FOR UPDATE`, [assignmentId])).rows[0];
    if (!a) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
    if (a.status !== 'submitted') throw new ConflictError('STATE', 'Csak beküldött értékelés nézhető át.');
    const rep = (await c.query<{ critical: boolean }>(`SELECT critical FROM qa_reports WHERE assignment_id = $1`, [a.id])).rows[0];
    if (rep?.critical && outcome === 'reviewed' && n.length < 10)
      throw new ConflictError('NEED_NOTE', 'Kritikus problémánál az átengedéshez írj indoklást (legalább 10 karakter), vagy kérj újratesztet.');
    if (outcome === 'retest_required' && n.length < 3) throw new ConflictError('NEED_NOTE', 'Írd le röviden, mit kell újratesztelni.');
    await c.query(`UPDATE qa_assignments SET status = $2, reviewed_at = now(), reviewed_by = $3, review_note = $4, updated_at = now() WHERE id = $1`, [a.id, outcome, by.id, n.slice(0, 2000)]);
    await audit({ userId: by.id, action: outcome === 'reviewed' ? 'qa_reviewed' : 'qa_retest_required', entityType: 'qa_assignment', entityId: a.id }, c);
  });
  await enqueueStatus(assignmentId, outcome);
}

/** Piszkozat mentése (Slack-modal vagy app) – csak a kijelölt tesztelő, nyitott feladatnál. */
export async function saveDraft(assignmentId: string, u: Actor, data: Record<string, unknown>, source: 'app' | 'slack') {
  const a = await loadAssignment(assignmentId);
  if (!a || a.tester_id !== u.id) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladatod.');
  if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'Ezt a feladatot már beküldted vagy lezárták.');
  const r = await q1<{ updated_at: Date }>(`INSERT INTO qa_report_drafts (assignment_id, data, source) VALUES ($1, $2, $3)
    ON CONFLICT (assignment_id) DO UPDATE SET data = EXCLUDED.data, source = EXCLUDED.source, updated_at = now() RETURNING updated_at`, [assignmentId, JSON.stringify(data), source]);
  return { version: r!.updated_at.toISOString() };
}
/**
 * Automatikus mentés (Dani 2026-12-28): csak a most átírt mezők, saját időponttal – így egy nyitva hagyott űrlap nem írja felül a közben Slackben
 * vagy másik eszközön adott válaszokat. Ha közben beküldték, a mentés elutasítva.
 */
export async function saveDraftFields(assignmentId: string, u: Actor, set: Record<string, unknown>, clear: string[]) {
  return tx(async (c) => {
    const a = (await c.query<{ tester_id: string; status: QaStatus }>(`SELECT tester_id, status FROM qa_assignments WHERE id = $1 FOR UPDATE`, [assignmentId])).rows[0];
    if (!a || a.tester_id !== u.id) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladatod.');
    if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'Ezt a feladatot már beküldted vagy lezárták.');
    const old = (await c.query<{ data: Record<string, unknown>; updated_at: Date }>(`SELECT data, updated_at FROM qa_report_drafts WHERE assignment_id = $1`, [assignmentId])).rows[0];
    const now = (await c.query<{ now: Date }>(`SELECT clock_timestamp() AS now`)).rows[0].now.toISOString();
    const { _at, ...data } = (old?.data ?? {}) as Record<string, unknown>;
    const at = { ...((_at ?? {}) as Record<string, string>) };
    for (const k of Object.keys(data)) at[k] ??= new Date(old!.updated_at).toISOString();
    for (const [k, v] of Object.entries(set)) { if (v === undefined) continue; data[k] = v; at[k] = now; }
    for (const k of clear) { delete data[k]; at[k] = now; }
    await c.query(`INSERT INTO qa_report_drafts (assignment_id, data, source) VALUES ($1, $2, 'app')
      ON CONFLICT (assignment_id) DO UPDATE SET data = EXCLUDED.data, source = 'app', updated_at = now()`, [assignmentId, JSON.stringify({ ...data, _at: at })]);
    return { savedAt: now };
  });
}
export async function loadDraft(assignmentId: string) {
  return q1<{ data: Record<string, unknown>; source: string; updated_at: Date }>(`SELECT data, source, updated_at FROM qa_report_drafts WHERE assignment_id = $1`, [assignmentId]);
}

// ---------------------------------------------------------------------------------------------
// Nézetek
// ---------------------------------------------------------------------------------------------
export type ReportRow = Record<DimKey, number> & { s_story: number | null; id: string; assignment_id: string; game_id: string; tester_id: string; tester_name: string; strengths: string; weaknesses: string;
  bugs: string; suggestions: string; overall: string; device: string; playtime_min: number; build: string; tested_on: string; critical: boolean; created_at: Date; status: QaStatus; review_note: string };

const REPORT_SQL = `SELECT r.*, u.name AS tester_name, a.status, a.review_note FROM qa_reports r JOIN qa_assignments a ON a.id = r.assignment_id JOIN users u ON u.id = r.tester_id`;

export type InboxItem = { id: string; game_id: string; game_name: string; tester_id: string; tester_name: string; status: QaStatus; due_on: string; overdue: boolean;
  platform: string; build: string; has_key: boolean; key_approved: boolean; key_status: string | null; key_hint: string | null; critical: boolean | null; score: number | null; created_at: Date;
  slack_permalink: string | null; /** a főüzenet a Slack sorában (null: nem került bele) */ slack_main: string | null; /** nyitott feladat kulcs és build-link nélkül */ no_access: boolean; source: string | null; auto: boolean; overall: string | null; submitted_at: Date | null };

/** QA-beérkező: Admin / Csapattag. A kulcs-részlet (utolsó 4 karakter) csak Adminnak. */
export async function qaInbox(u: Who, f: { gameId?: string | null } = {}): Promise<InboxItem[]> {
  needManager(u);
  const rows = await q<InboxItem & Record<DimKey, number | null>>(`SELECT a.id, a.game_id, g.name AS game_name, a.tester_id, t.name AS tester_name, a.status, a.due_on,
      (a.status IN ('assigned','in_progress') AND a.due_on < $2::date) AS overdue, a.platform, a.build, (a.key_id IS NOT NULL) AS has_key, (a.key_approved_at IS NOT NULL) AS key_approved,
      k.status AS key_status, '••••' || k.key_hint AS key_hint, r.critical, left(r.overall, 240) AS overall, a.submitted_at, a.slack_permalink, (SELECT o.status FROM slack_outbox o WHERE o.kind = 'qa_main' AND o.assignment_id = a.id) AS slack_main,
      (a.status IN ('assigned','in_progress') AND a.key_id IS NULL AND a.build_url = '') AS no_access, r.source, (a.assigned_by IS NULL) AS auto, r.s_gameplay, r.s_visual, r.s_technical, r.s_vr, r.s_unique, r.s_replay, r.s_commercial, a.created_at
    FROM qa_assignments a JOIN games g ON g.id = a.game_id JOIN users t ON t.id = a.tester_id LEFT JOIN game_keys k ON k.id = a.key_id LEFT JOIN qa_reports r ON r.assignment_id = a.id
    WHERE ($1::uuid IS NULL OR a.game_id = $1)
    ORDER BY CASE a.status WHEN 'submitted' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'assigned' THEN 2 WHEN 'retest_required' THEN 3 WHEN 'reviewed' THEN 4 ELSE 5 END, a.due_on, a.created_at DESC
    LIMIT 300`, [f.gameId ?? null, today()]);
  return rows.map((r) => {
    const { s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, ...rest } = r;
    const sc = { s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial };
    return { ...rest, key_hint: isQaManager(u) ? rest.key_hint : null, score: s_gameplay === null ? null : qaScore(sc as Record<DimKey, number>) };
  });
}

/** A feladat nyitott kulcs-hibája (a feladat oldalához). A levél szövege csak Adminnak / Csapattagnak. */
export async function openKeyProblem(assignmentId: string, manager: boolean): Promise<{ at: Date; threadId: string | null; letter: string } | null> {
  const p = await q1<{ created_at: Date; thread_id: string | null; letter: string }>(`SELECT created_at, thread_id, letter FROM qa_key_problems WHERE assignment_id = $1 AND status = 'nyitott'`, [assignmentId]);
  return p ? { at: p.created_at, threadId: manager ? p.thread_id : null, letter: manager ? p.letter : '' } : null;
}

/** Egy feladat részletei. Tesztelő: csak a sajátja, üzleti adat nélkül. Admin/Csapattag: minden QA-adat. */
export async function assignmentView(id: string, u: Actor) {
  const a = await q1<AssignmentRow & { game_name: string; tester_name: string; assigned_by_name: string | null; key_status: string | null; key_platform: string | null;
    key_expires_on: string | null; key_hint: string | null; revealed_count: number | null }>(
    `SELECT a.*, g.name AS game_name, t.name AS tester_name, b.name AS assigned_by_name, k.status AS key_status, k.platform AS key_platform, k.expires_on AS key_expires_on,
      '••••' || k.key_hint AS key_hint, k.revealed_count
     FROM qa_assignments a JOIN games g ON g.id = a.game_id JOIN users t ON t.id = a.tester_id LEFT JOIN users b ON b.id = a.assigned_by LEFT JOIN game_keys k ON k.id = a.key_id
     WHERE a.id = $1`, [id]);
  if (!a) return null;
  const mine = a.tester_id === u.id;
  const manager = isQaManager(u);
  if (!mine && !manager) return null;
  const report = await q1<ReportRow>(`${REPORT_SQL} WHERE r.assignment_id = $1`, [id]);
  const notes = await q<{ id: string; text: string; is_tester: boolean; name: string | null; created_at: Date; edited_at: Date | null }>(
    `SELECT n.id, n.text, n.is_tester, u.name, n.created_at, n.edited_at FROM qa_thread_notes n LEFT JOIN users u ON u.id = n.user_id
     WHERE n.assignment_id = $1 AND n.deleted_at IS NULL ORDER BY n.created_at`, [id]);
  // a mentett piszkozat + a Slack-threadbe írt válaszok (mezőnként a frissebb); a pontokat csak a tesztelő látja előre, a menedzser csak azt, hol tart
  const md = OPEN.includes(a.status) ? await mergedDraft(id) : null;
  const draft = mine && md && Object.keys(md.data).length ? md.data : null;
  const thread = md?.state.hasNotes ? { dims: md.state.dims, complete: md.state.complete, missing: md.state.missing.map((k) => labelOf(k)), quotes: mine ? md.fromThread : {} } : null;
  const slack = isAdmin(u) ? { inUse: slackInUse(await getSlackSettings()), items: await outboxList(20, id) } : null;
  const keyState = !a.key_id ? 'nincs' : a.key_status === 'visszavonva' ? 'visszavonva' : !a.key_approved_at ? 'jovahagyasra_var' : a.key_status === 'bevaltva' ? 'bevaltva' : 'elerheto';
  return {
    id: a.id, gameId: a.game_id, gameName: a.game_name, testerId: a.tester_id, testerName: a.tester_name, assignedBy: a.assigned_by_name, status: a.status, dueOn: a.due_on,
    overdue: OPEN.includes(a.status) && a.due_on < today(), platform: a.platform, build: a.build, buildUrl: a.build_url, brief: a.brief, retestOf: a.retest_of, hasStory: a.has_story,
    reviewNote: a.review_note, reviewedAt: a.reviewed_at, submittedAt: a.submitted_at,
    keyState, keyId: mine && a.key_approved_at ? a.key_id : null, keySeen: mine && (a.revealed_count ?? 0) > 0, keyProblem: await openKeyProblem(id, manager), keyPlatform: a.key_platform, keyExpiresOn: a.key_expires_on, keyHint: manager ? a.key_hint : null, keyRevealed: manager ? a.revealed_count : null,
    report: report ? { ...report, score: qaScore(report) } : null,
    mine, manager, admin: isAdmin(u),
    slackPermalink: a.slack_permalink, slackPosted: !!a.slack_ts, notes, draft, draftAt: mine && md ? md.at : null, draftSaved: mine && !!md?.saved, thread, slack,
  };
}
export type AssignmentView = NonNullable<Awaited<ReturnType<typeof assignmentView>>>;

/** A tesztelő saját feladatai (üzleti adat nélkül). */
export async function myAssignments(u: Actor) {
  return q<{ id: string; game_id: string; game_name: string; status: QaStatus; due_on: string; overdue: boolean; platform: string; build: string; key_ready: boolean }>(
    `SELECT a.id, a.game_id, g.name AS game_name, a.status, a.due_on, (a.status IN ('assigned','in_progress') AND a.due_on < $2::date) AS overdue, a.platform, a.build,
       (a.key_approved_at IS NOT NULL AND k.status IN ('kiadva','bevaltva')) AS key_ready
     FROM qa_assignments a JOIN games g ON g.id = a.game_id LEFT JOIN game_keys k ON k.id = a.key_id
     WHERE a.tester_id = $1 AND a.status <> 'cancelled'
     ORDER BY (a.status IN ('assigned','in_progress')) DESC, a.due_on, a.created_at DESC`, [u.id, today()]);
}

export type GameQa = {
  reports: (ReportRow & { score: number })[];
  dims: { key: DimKey; label: string; median: number | null; mean: number | null; min: number | null; max: number | null; divergent: boolean }[];
  scoreMedian: number | null; scoreMean: number | null; critical: number; open: number; hasHumanTest: boolean; warning: string | null;
};
/** Játék QA-összegzése: külön vélemények, dimenziónként medián/átlag, eltérés, kritikus hibák, teszt nélküli figyelmeztetés. */
export async function gameQa(gameId: string, stage: string): Promise<GameQa> {
  const reports = (await q<ReportRow>(`${REPORT_SQL} WHERE r.game_id = $1 AND a.status <> 'cancelled' ORDER BY r.created_at`, [gameId])).map((r) => ({ ...r, score: qaScore(r) }));
  const open = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM qa_assignments WHERE game_id = $1 AND status IN ('assigned','in_progress')`, [gameId]))!.n;
  const dims = DIMENSIONS.map((d) => {
    const xs = reports.map((r) => r[d.key]);
    const min = xs.length ? Math.min(...xs) : null, max = xs.length ? Math.max(...xs) : null;
    return { key: d.key, label: d.label, median: median(xs), mean: round1(mean(xs)), min, max, divergent: xs.length > 1 && max! - min! >= DIVERGENCE_POINTS };
  });
  const scores = reports.map((r) => r.score);
  const hasHumanTest = reports.length > 0;
  const warning = !hasHumanTest && DECISION_STAGES.includes(stage)
    ? 'Ehhez a játékhoz még nincs emberi játékteszt, pedig döntési szakaszban van. A végleges publishing döntés előtt legalább egy valódi teszt kell.' : null;
  return { reports, dims, scoreMedian: median(scores), scoreMean: round1(mean(scores)), critical: reports.filter((r) => r.critical).length, open, hasHumanTest, warning };
}

/** Figyelmeztetés kézi szakaszváltásnál (nem tilt – Dani döntése). */
export async function stageWarning(gameId: string, stage: string): Promise<string | null> {
  if (!DECISION_STAGES.includes(stage)) return null;
  const r = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM qa_reports r JOIN qa_assignments a ON a.id = r.assignment_id WHERE r.game_id = $1 AND a.status <> 'cancelled'`, [gameId]);
  return r!.n ? null : 'Figyelem: ehhez a játékhoz még nincs emberi játékteszt. A szakaszt elmentettük, de a végleges döntés előtt kérj tesztet.';
}

// ---------------------------------------------------------------------------------------------
// Emlékeztetők (worker) – budapesti 8 és 20 óra között, naponta legfeljebb egyszer feladatonként
// ---------------------------------------------------------------------------------------------
/** A lejárt feladatról ennyi munkanaponként újra szólunk, amíg nincs beküldve, új határidő vagy visszavonás (2026-12-28: eddig csak egyszer). */
const OVERDUE_REPEAT = 3;
/** Akinél nem működött a kulcs, és még nem kapott másikat (build-link sincs), azt nem sürgetjük – nem rajta múlik. */
const NOT_WAITING_KEY = `NOT (a.build_url = '' AND EXISTS (SELECT 1 FROM qa_key_problems kp WHERE kp.assignment_id = a.id AND kp.status = 'nyitott'))`;
export async function runQaReminders(now = new Date()): Promise<{ reminded: number; overdue: number }> {
  const h = budapestParts(now).h;
  if (h < 8 || h >= 20) return { reminded: 0, overdue: 0 };
  const day = budapestDay(now);
  const tomorrow = addDays(day, 1);
  const soon = await q<{ id: string; tester_id: string; due_on: string; game_name: string }>(
    `UPDATE qa_assignments a SET reminded_on = $1 FROM games g
     WHERE g.id = a.game_id AND a.status IN ('assigned','in_progress') AND ${NOT_WAITING_KEY} AND a.due_on IN ($1::date, $2::date) AND a.reminded_on IS DISTINCT FROM $1::date
     RETURNING a.id, a.tester_id, a.due_on, g.name AS game_name`, [day, tomorrow]);
  for (const a of soon) {
    await notifyUsers([a.tester_id], 'Tesztfeladat határideje', `${a.game_name} – határidő: ${a.due_on === day ? 'ma' : 'holnap'}`, `/teszteles/${a.id}`);
    if (a.due_on === day) await enqueueThread('qa_reminder', a.id, `qa_reminder:${a.id}:${day}`);   // Slack: a határidő napján (8.1/6)
  }
  const late = await q<{ id: string; tester_id: string; assigned_by: string | null; due_on: string; game_name: string; tester_name: string }>(
    `UPDATE qa_assignments a SET overdue_on = $1 FROM games g, users t
     WHERE g.id = a.game_id AND t.id = a.tester_id AND a.status IN ('assigned','in_progress') AND ${NOT_WAITING_KEY} AND a.due_on < $1::date AND (a.overdue_on IS NULL OR a.overdue_on <= $2::date)
     RETURNING a.id, a.tester_id, a.assigned_by, a.due_on, g.name AS game_name, t.name AS tester_name`, [day, backWorkdays(day, OVERDUE_REPEAT)]);
  for (const a of late) {
    await notifyUsers([a.tester_id], 'Lejárt tesztfeladat', `${a.game_name} – a határidő ${a.due_on} volt.`, `/teszteles/${a.id}`);
    await enqueueThread('qa_reminder', a.id, `qa_reminder:${a.id}:${day}`);
    // eszkaláció emberhez: a kiosztónak és az adminoknak (újrakiosztás vagy határidő-módosítás)
    const admins = await q<{ id: string }>(`SELECT id FROM users WHERE active AND role = 'admin'`);
    await notifyUsers([...(a.assigned_by ? [a.assigned_by] : []), ...admins.map((x) => x.id)].filter((x) => x !== a.tester_id),
      'Lejárt tesztfeladat', `${a.game_name} – ${a.tester_name}, határidő: ${a.due_on}. Adj új határidőt, vagy oszd ki másnak.`, `/teszteles/${a.id}`);
  }
  return { reminded: soon.length, overdue: late.length };
}
/** YYYY-MM-DD − n munkanap. */
function backWorkdays(day: string, n: number): string {
  let d = day;
  for (let left = n; left > 0;) { d = addDays(d, -1); const wd = new Date(d + 'T12:00:00Z').getUTCDay(); if (wd !== 0 && wd !== 6) left--; }
  return d;
}
function addDays(day: string, n: number) {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
