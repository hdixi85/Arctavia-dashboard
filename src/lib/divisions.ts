import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { audit } from './audit';
import { forChat, lastMessages, unknownFigures } from './chat-review';
import { q, q1, tx } from './db';
import { DIVISION_LABEL, humanOnly, isDivision, type Division } from './division-util';
import { ConflictError } from './errors';
import { maskKeys } from './keys';
import { incompleteParts } from './placeholders';
import { isStopped } from './stops';
import { assignees, FLOW, newTasksHeading, tellTester, updateTask } from './tasks';
import { quoteAtUrl } from './web-verify';

/**
 * Feladatok kiosztása a divízióknak (Dani, 2026-12-22, a terv jóváhagyva: „1. igen 2 ok 3ok”).
 *  1. A még megválaszolatlan levelekből jövő javaslat magától feladat lesz, és „Kiosztásra vár” (promoteSuggestions, worker).
 *  2. Az Admin / Csapattag kiosztja egy divíziónak (assignTasks) – egyenként vagy többet egyszerre.
 *  3. A divíziót a Claude viszi az ütemezett futásban (/api/ingest/division-tasks): az eredménnyel a feladat rögtön „Kész”.
 *  4. Ha nem tudja elvégezni, a kiosztóhoz kerül („Emberre vár”), az okkal és a teendővel.
 * A kiosztás semmire nem jogosít: a divízió nem küld levelet, nem posztol, nem költ, nem ír alá és nem dönt.
 */
export const DIVISION_BATCH = 8;
export const DIVISION_MAX_TRIES = 3;
const PROMOTE_BATCH = 50;

/** A még megválaszolatlan levelekből jövő javaslatok feladattá alakítása. A már megválaszolt levélből jövő javaslatról továbbra is ember dönt. */
export async function promoteSuggestions(limit = PROMOTE_BATCH): Promise<number> {
  if (await isStopped('workers')) return 0;
  return tx(async (c) => {
    const rows = (await c.query<{ id: string; thread_id: string; title: string; reason: string; kind: string; priority: string; due_on: string | null; division: string | null; division_why: string }>(
      `SELECT s.id, s.thread_id, s.title, s.reason, s.kind, s.priority, to_char(s.due_on, 'YYYY-MM-DD') AS due_on, s.division, s.division_why
         FROM task_suggestions s JOIN mail_threads t ON t.id = s.thread_id
        WHERE s.status = 'javaslat' AND t.hidden_at IS NULL AND t.state IN ('valaszra_var', 'kesobbre')
        ORDER BY s.created_at LIMIT $1 FOR UPDATE OF s SKIP LOCKED`, [limit])).rows;
    for (const s of rows) {
      const r = await c.query<{ id: string }>(`INSERT INTO todos (title, reason, kind, priority, due_at, source, source_ref, division_hint, division_why)
        VALUES ($1, $2, $3, $4, $5::timestamptz, 'level', $6, $7, $8) RETURNING id`,
      [s.title, s.reason, s.kind, s.priority, s.due_on ? `${s.due_on} 23:59:59 Europe/Budapest` : null, s.thread_id, s.division, s.division_why]);
      const id = r.rows[0].id;
      await c.query(`UPDATE task_suggestions SET status = 'elfogadva', decided_at = now(), todo_id = $2 WHERE id = $1`, [s.id, id]);
      await c.query(`INSERT INTO todo_events (todo_id, kind, to_value) VALUES ($1, 'letrehozva', $2)`, [id, s.title]);
      await audit({ action: 'task_auto_created', entityType: 'todo', entityId: id, details: { suggestionId: s.id } }, c);
    }
    return rows.length;
  });
}

export type AssignItem = { id: string; to: string; note?: string };
/** Kiosztás: `to` = divízió, egy felhasználó azonosítója, vagy „vissza” (visszavétel a divíziótól). Feladatonként külön eredmény. */
export async function assignTasks(items: AssignItem[], userId: string) {
  const results: { id: string; ok: boolean; reason?: string }[] = [];
  const given = new Map<string, string[]>();   // kinek mi jutott – a Tesztelő egy értesítést kap, nem feladatonként egyet
  for (const it of items) {
    try {
      if (it.to !== 'vissza' && !isDivision(it.to)) {
        const r = await assignPerson(it.id, it.to, it.note, userId);
        if (r?.given) given.set(r.given, [...(given.get(r.given) ?? []), r.title]);
        results.push({ id: it.id, ok: true }); continue;
      }
      await assignDivision(it.id, it.to as Division | 'vissza', it.note, userId);
      results.push({ id: it.id, ok: true });
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
      results.push({ id: it.id, ok: false, reason: e.message });
    }
  }
  for (const [who, titles] of given) await tellTester(who, newTasksHeading(titles.length), titles);
  return results;
}

async function assignPerson(id: string, ownerId: string, note: string | undefined, userId: string) {
  const t = await q1<{ status: string }>(`SELECT status FROM todos WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return updateTask(id, { ownerId, note, ...(t && ['kesz', 'elutasitott'].includes(t.status) ? { status: 'uj' as const } : {}) }, userId, true);
}

async function assignDivision(id: string, to: Division | 'vissza', note: string | undefined, userId: string) {
  await tx(async (c) => {
    const t = (await c.query<{ title: string; status: string; division: Division | null; flow: string }>(
      `SELECT t.title, t.status, t.division, ${FLOW} AS flow FROM todos t WHERE t.id = $1 AND t.deleted_at IS NULL FOR UPDATE`, [id])).rows[0];
    if (!t) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
    const from = t.division ? DIVISION_LABEL[t.division] : null;
    if (to === 'vissza') {
      if (t.flow !== 'divizio') throw new ConflictError('DECIDED', 'Ez a feladat már nincs a divíziónál.');
      await c.query(`UPDATE todos SET division = NULL, division_run = NULL, status = 'uj', updated_at = now() WHERE id = $1`, [id]);
    } else {
      if (t.flow === 'divizio' && t.division === to) throw new ConflictError('DECIDED', 'Ez a feladat már ennél a divíziónál van.');
      await c.query(`UPDATE todos SET division = $2, division_run = $3, division_tries = 0, assigned_by = $4, assigned_at = now(), result_at = NULL,
          owner_id = NULL, owner = '', status = 'folyamatban', blocked_reason = NULL, done_at = NULL, updated_at = now() WHERE id = $1`, [id, to, randomUUID(), userId]);
    }
    await c.query(`INSERT INTO todo_events (todo_id, user_id, kind, from_value, to_value, note) VALUES ($1, $2, 'divizio', $3, $4, '')`,
      [id, userId, from, to === 'vissza' ? 'kiosztásra vár' : DIVISION_LABEL[to]]);
    if (note?.trim()) await c.query(`INSERT INTO todo_events (todo_id, user_id, kind, note) VALUES ($1, $2, 'megjegyzes', $3)`, [id, userId, note.trim().slice(0, 1000)]);
    await audit({ userId, action: 'task_division', entityType: 'todo', entityId: id, details: { to } }, c);
  });
}

type DTask = { id: string; division: Division; division_run: string; title: string; reason: string; kind: string; priority: string; source: string; source_ref: string | null;
  due_at: string | null; project_name: string | null; result: string; assigned_by: string | null; division_tries: number };
/** A divízióknál lévő, elvégezhető feladatok (ami egy másik nyitott feladatra vár, az még nem). */
const DUE = `FROM todos t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN todos d ON d.id = t.depends_on
  WHERE t.deleted_at IS NULL AND (p.id IS NULL OR p.deleted_at IS NULL) AND ${FLOW} = 'divizio'
    AND (d.id IS NULL OR d.deleted_at IS NOT NULL OR d.status IN ('kesz', 'elutasitott'))`;
const COLS = `t.id, t.division, t.division_run, t.title, t.reason, t.kind, t.priority, t.source, t.source_ref, t.due_at, p.name AS project_name, t.result, t.assigned_by, t.division_tries`;

export async function divisionTasksOpen(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n ${DUE}`))!.n;
}

/** A feladathoz tartozó források: a levelezés (ha levélből jött és nincs elrejtve) és az emberi megjegyzések. */
async function context(t: DTask) {
  const th = t.source === 'level' && t.source_ref ? await q1<{ id: string; provider_thread_id: string; subject: string; state: string; summary: string | null }>(
    `SELECT t.id, t.provider_thread_id, t.subject, t.state, (SELECT b.data->>'summary' FROM briefing_items b WHERE b.thread_id = t.id ORDER BY b.created_at DESC LIMIT 1) AS summary
       FROM mail_threads t WHERE t.id::text = $1 AND t.hidden_at IS NULL`, [t.source_ref]) : null;
  const msgs = th ? await lastMessages([th.id], 8) : [];
  const notes = (await q<{ note: string }>(`SELECT note FROM todo_events WHERE todo_id = $1 AND kind = 'megjegyzes' AND user_id IS NOT NULL ORDER BY at, id`, [t.id])).map((n) => n.note);
  // a Social Inbox szövegét a Claude csak a fiók külön engedélyével kaphatja meg (14.3) – itt csak a cím megy át
  const reason = t.source === 'social' ? '' : t.reason;
  return { th, msgs, notes, reason };
}

export async function divisionTasksPending(limit = DIVISION_BATCH) {
  const rows = await q<DTask>(`SELECT ${COLS} ${DUE} ORDER BY (t.priority = 'magas') DESC, t.assigned_at LIMIT $1`, [limit]);
  const tasks = [];
  for (const t of rows) {
    const { th, msgs, notes, reason } = await context(t);
    tasks.push({ taskId: t.id, run: t.division_run, division: t.division, title: maskKeys(t.title), reason: maskKeys(reason), kind: t.kind, priority: t.priority, due: t.due_at, project: t.project_name,
      humanOnly: humanOnly(t), notes: notes.map(maskKeys), ...(t.result ? { previousResult: t.result } : {}),
      ...(th ? { thread: { providerThreadId: th.provider_thread_id, subject: th.subject, answered: !['valaszra_var', 'kesobbre'].includes(th.state), summary: th.summary, messages: msgs.map((m) => forChat(m, 5000)) } } : {}) });
  }
  return { tasks, remaining: await divisionTasksOpen() };
}

export const DivisionIngest = z.object({
  items: z.array(z.object({
    taskId: z.string().uuid(), run: z.string().uuid(),
    outcome: z.enum(['kesz', 'elakadt']),
    result: z.string().max(5000).default(''),
    stuckReason: z.string().max(240).nullable().optional(),
    todo: z.string().max(240).nullable().optional(),
    sources: z.array(z.object({ url: z.string().url().max(500), quote: z.string().min(8).max(400) })).max(6).default([]),
  })).min(1).max(DIVISION_BATCH),
});
type Item = z.infer<typeof DivisionIngest>['items'][number];

/** A divízió nem küld, nem posztol, nem költ, nem ír alá – ilyet állító eredményt nem fogadunk el. */
const CLAIMS_ACTION = /(?<!\p{L})(elküldtem|elküldtük|kiküldtem|kiküldtük|kiposztoltam|kiposztoltuk|posztoltam|posztoltuk|közzétettem|közzétettük|kifizettem|kifizettük|aláírtam|aláírtuk|megrendeltem|megrendeltük)(?!\p{L})/iu;

async function problem(t: DTask, it: Item): Promise<{ reason: string } | { sources: { url: string; quote: string }[] }> {
  const all = [it.result, it.stuckReason ?? '', it.todo ?? ''].join('\n');
  if (it.outcome === 'kesz' && it.result.trim().length < 20) return { reason: 'Kész feladathoz írd le az eredményt (result, legalább 20 karakter).' };
  if (it.outcome === 'elakadt' && ((it.stuckReason ?? '').trim().length < 5 || (it.todo ?? '').trim().length < 5)) return { reason: 'Elakadásnál add meg az okot (stuckReason) és az ember teendőjét (todo).' };
  if (it.outcome === 'kesz' && humanOnly(t)) return { reason: 'Ezt csak ember zárhatja le (játék kipróbálása vagy végső döntés) – outcome = "elakadt", az előkészítést a result mezőbe írd.' };
  if (incompleteParts(all).some((x) => x !== '(üres szöveg)')) return { reason: 'Kitöltetlen rész a szövegben.' };
  if (CLAIMS_ACTION.test(all)) return { reason: 'A divízió nem küld levelet, nem posztol, nem fizet és nem ír alá – ilyet ne állíts.' };
  const sources: { url: string; quote: string }[] = [];
  for (const s of it.sources) if (await quoteAtUrl(s.url, s.quote)) sources.push(s);
  const { th, msgs, notes, reason } = await context(t);
  const bad = unknownFigures(all, [t.title, reason, t.project_name ?? '', th?.subject ?? '', ...notes, ...msgs.map((m) => m.body_text), ...sources.map((s) => s.quote)]);
  if (bad.length) return { reason: `Forrás nélküli szám: ${bad.join(', ')} – csak a levelekben, a feladatban vagy ellenőrzött forrás-idézetben (sources) szereplő szám maradhat.` };
  return { sources };
}

export async function ingestDivisionTasks(input: z.infer<typeof DivisionIngest>, keyId: string) {
  const results: { taskId: string; ok: boolean; reason?: string; droppedSources?: number; toHuman?: boolean }[] = [];
  const stuck = new Map<string, string[]>();
  for (const it of input.items) {
    const t = await q1<DTask>(`SELECT ${COLS} ${DUE} AND t.id = $1 AND t.division_run = $2`, [it.taskId, it.run]);
    if (!t) { results.push({ taskId: it.taskId, ok: false, reason: 'Ez a feladat már nincs a divíziónál, vagy közben újra kiosztották – kérd le újra.' }); continue; }
    const p = await problem(t, it);
    if ('reason' in p) {
      const tries = await q1<{ n: number }>(`UPDATE todos SET division_tries = division_tries + 1 WHERE id = $1 AND division_run = $2 RETURNING division_tries AS n`, [t.id, it.run]);
      const give = (tries?.n ?? 0) >= DIVISION_MAX_TRIES;
      if (give) {
        const who = await finish(t, it.run, { outcome: 'elakadt', result: '', sources: [], blocked: `A Claude eredményét az app ${DIVISION_MAX_TRIES}-szor nem fogadta el. Teendő: végezd el te, vagy pontosítsd a feladatot, és oszd ki újra.` });
        if (who) stuck.set(who, [...(stuck.get(who) ?? []), t.title]);
      }
      results.push({ taskId: t.id, ok: false, reason: p.reason, ...(give ? { toHuman: true } : {}) });
      continue;
    }
    const who = await finish(t, it.run, { outcome: it.outcome, result: maskKeys(it.result.trim()), sources: p.sources,
      blocked: it.outcome === 'elakadt' ? maskKeys(`${it.stuckReason!.trim()} Teendő: ${it.todo!.trim()}`) : null });
    if (who === undefined) { results.push({ taskId: t.id, ok: false, reason: 'Közben módosították a feladatot – kérd le újra.' }); continue; }
    if (who) stuck.set(who, [...(stuck.get(who) ?? []), t.title]);
    results.push({ taskId: t.id, ok: true, ...(it.sources.length > p.sources.length ? { droppedSources: it.sources.length - p.sources.length } : {}) });
  }
  // nem feladatonként: egy betöltésről személyenként egy értesítés
  const { notifyUsers } = await import('./qa');
  for (const [who, titles] of stuck) await notifyUsers([who], titles.length === 1 ? 'Egy feladat rád vár' : `${titles.length} feladat rád vár`,
    titles.slice(0, 3).join(' · '), '/feladatok?n=ember');
  await audit({ action: 'ingest_division_tasks', entityType: 'ingest_key', entityId: keyId, details: { ok: results.filter((r) => r.ok).length, refused: results.filter((r) => !r.ok).length } });
  return { results };
}

/** Lezárás vagy átadás embernek. Visszaad: a felelős azonosítója (elakadás), null (kész vagy nincs kinek), undefined (közben változott). */
async function finish(t: DTask, run: string, r: { outcome: 'kesz' | 'elakadt'; result: string; sources: { url: string; quote: string }[]; blocked: string | null }): Promise<string | null | undefined> {
  let owner: string | null = null;
  if (r.outcome === 'elakadt') {
    const people = await assignees();   // adminok elöl
    owner = people.find((p) => p.id === t.assigned_by)?.id ?? people[0]?.id ?? null;
  }
  return tx(async (c) => {
    const u = await c.query(`UPDATE todos t SET status = $3, done_at = CASE WHEN $3 = 'kesz' THEN now() END, result = $4, result_sources = $5, result_at = now(), blocked_reason = $6, owner_id = $7,
        owner = coalesce((SELECT name FROM users WHERE id = $7), ''), updated_at = now() WHERE t.id = $1 AND t.division_run = $2 AND t.deleted_at IS NULL AND ${FLOW} = 'divizio' RETURNING t.id`,
    [t.id, run, r.outcome === 'kesz' ? 'kesz' : 'blokkolt', r.result, JSON.stringify(r.sources), r.blocked, owner]);
    if (!u.rowCount) return undefined;
    // a napló nem tartalmaz levélből származó szöveget (a naplót levél-jog nélkül is látni)
    await c.query(`INSERT INTO todo_events (todo_id, kind, from_value, to_value) VALUES ($1, 'divizio', $2, $3)`, [t.id, DIVISION_LABEL[t.division], r.outcome === 'kesz' ? 'elvégezve' : 'elakadt, emberre vár']);
    if (r.outcome === 'kesz') await c.query(`UPDATE reminders SET status = 'lefutott' WHERE target_type = 'todo' AND target_id = $1 AND status = 'aktiv'`, [t.id]);
    await audit({ action: r.outcome === 'kesz' ? 'task_division_done' : 'task_division_stuck', entityType: 'todo', entityId: t.id, details: { division: t.division } }, c);
    return owner;
  });
}
