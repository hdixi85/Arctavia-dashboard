import { z } from 'zod';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { DIVISIONS, type Division } from './division-util';
import { ConflictError } from './errors';
import { maskKeys } from './keys';
import { incompleteParts } from './placeholders';
import { createTask, KINDS, PRIORITIES } from './tasks';
import { quoteFound } from './tracking';

/**
 * 16.1 Feladat-javaslatok a levelekből (Dani, 2026-12-14: „Mehet”). A chat a levelezésből megmondja, kinek mi a teendője
 * (döntés, adatbekérés, teszt…). Ez csak JAVASLAT: feladat akkor lesz belőle, ha Admin vagy Csapattag elfogadja („MANUAL” mód, a leírás szerint).
 * Felelős csak aktív Admin / Csapattag lehet (név szerint); határidő csak akkor, ha a levélben szó szerint szerepel (idézettel).
 * Egy levelezésben ugyanaz a teendő csak egyszer; az elvetett sem jön vissza. Levelet nem küld, nem értesít minden javaslatról külön.
 */
export const MAX_PER_THREAD = 3;
export const TaskSuggestionSchema = z.object({
  title: z.string().min(3).max(200),
  reason: z.string().max(600).default(''),
  kind: z.enum(KINDS).default('feladat'),
  priority: z.enum(PRIORITIES).default('kozepes'),
  owner: z.string().max(100).nullable().optional(),        // az assignees egyik neve, vagy null
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  dueQuote: z.string().max(300).nullable().optional(),
  // melyik divíziónak való (Dani 2026-12-22) – csak javaslat, a kiosztás az emberé; hibás érték nem dobja el a többi mezőt
  division: z.enum(DIVISIONS).nullable().optional().catch(null),
  divisionWhy: z.string().max(200).nullable().optional().catch(null),
});
export type TaskSuggestionIn = z.infer<typeof TaskSuggestionSchema>;

const normTitle = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export type StoreResult = { added: number; skipped: { title: string; reason: string }[] };
/** Egy levelezés javaslatainak mentése (a chat betöltésekor). A levelezés ezzel „átnézett” lesz a jelenlegi utolsó levélig. */
export async function storeTaskSuggestions(threadId: string, items: TaskSuggestionIn[]): Promise<StoreResult> {
  const t = await q1<{ last_message_id: string | null }>(`SELECT last_message_id FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t) return { added: 0, skipped: items.map((i) => ({ title: i.title, reason: 'Ismeretlen levelezés.' })) };
  const people = await q<{ id: string; name: string }>(`SELECT id, name FROM users WHERE active AND role IN ('admin', 'csapattag')`);
  const texts = (await q<{ body_text: string; subject: string }>(`SELECT body_text, subject FROM mail_messages WHERE thread_id = $1`, [threadId])).flatMap((m) => [m.body_text, m.subject]);
  const res: StoreResult = { added: 0, skipped: [] };
  for (const it of items.slice(0, MAX_PER_THREAD)) {
    const title = it.title.trim();
    const skip = (reason: string) => res.skipped.push({ title, reason });
    if (incompleteParts(title + '\n' + it.reason).some((x) => x !== '(üres szöveg)')) { skip('Kitöltetlen rész a szövegben.'); continue; }
    let ownerId: string | null = null;
    if (it.owner) {
      const m = people.filter((p) => p.name.toLowerCase() === it.owner!.trim().toLowerCase());
      if (m.length !== 1) { skip(`Ismeretlen felelős: ${it.owner} (csak a megadott nevek egyike lehet, vagy null).`); continue; }
      ownerId = m[0].id;
    }
    let due: string | null = null;
    if (it.due) {
      if (!it.dueQuote || !quoteFound(it.dueQuote, texts)) { skip('A határidőhöz szó szerinti idézet kell a levélből (dueQuote) – ha nincs, a due legyen null.'); continue; }
      due = it.due;
    }
    const n = normTitle(title);
    if (!n) { skip('Üres cím.'); continue; }
    // ha már van ilyen nyitott feladat ebből a levelezésből, nem javasoljuk újra
    const dupTask = await q1(`SELECT 1 FROM todos WHERE source = 'level' AND source_ref = $1 AND deleted_at IS NULL AND status NOT IN ('kesz', 'elutasitott') AND lower(title) = lower($2)`, [threadId, title]);
    if (dupTask) { skip('Már van ilyen nyitott feladat.'); continue; }
    const r = await q(`INSERT INTO task_suggestions (thread_id, message_id, title, norm_title, reason, kind, priority, owner_id, due_on, due_quote, division, division_why)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (thread_id, norm_title) DO NOTHING RETURNING id`,
    [threadId, t.last_message_id, title, n, maskKeys(it.reason.trim()), it.kind, it.priority, ownerId, due, due ? it.dueQuote : null, it.division ?? null, maskKeys((it.divisionWhy ?? '').trim())]);
    if (r.length) res.added++; else skip('Ezt a teendőt ebben a levelezésben már javasolta (vagy elvetették).');
  }
  await q(`UPDATE mail_threads SET task_checked_msg = last_message_id WHERE id = $1`, [threadId]);
  return res;
}

/** Régi (már feldolgozott) levelezések visszamenőleges átnézése: válaszra vár, van összefoglaló, de teendő szempontból még nem nézte a chat. */
export async function pendingTaskChecks(limit = 15) {
  const rows = await q<{ id: string; provider_thread_id: string; subject: string; last_msg: string | null; summary: string | null; suggested: string | null }>(
    `SELECT t.id, t.provider_thread_id, t.subject, (SELECT m.provider_message_id FROM mail_messages m WHERE m.id = t.last_message_id) AS last_msg,
        b.data->>'summary' AS summary, b.data->>'suggestedAction' AS suggested
       FROM mail_threads t JOIN LATERAL (SELECT data FROM briefing_items b WHERE b.thread_id = t.id ORDER BY b.created_at DESC LIMIT 1) b ON true
      WHERE t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal' AND t.state = 'valaszra_var' AND t.task_checked_msg IS DISTINCT FROM t.last_message_id
      ORDER BY t.last_message_at DESC LIMIT $1`, [limit]);
  if (!rows.length) return [];
  const msgs = await q<{ thread_id: string; direction: string; from_name: string; from_addr: string; sent_at: string; body_text: string }>(
    `SELECT * FROM (SELECT m.thread_id, m.direction, m.from_name, m.from_addr, m.sent_at, m.body_text, row_number() OVER (PARTITION BY m.thread_id ORDER BY m.sent_at DESC) AS rn
       FROM mail_messages m WHERE m.thread_id = ANY($1)) x WHERE rn <= 4 ORDER BY sent_at`, [rows.map((r) => r.id)]);
  const open = await openTitles(rows.map((r) => r.id));
  return rows.map((r) => ({ providerThreadId: r.provider_thread_id, lastMessageId: r.last_msg, subject: r.subject, summary: r.summary, suggestedAction: r.suggested,
    openTasks: open.get(r.id) ?? [],
    messages: msgs.filter((m) => m.thread_id === r.id).map((m) => ({ direction: m.direction, from: m.from_name || m.from_addr, sentAt: m.sent_at, body: maskKeys(m.body_text).slice(0, 3000) })) }));
}
/** Levelezésenként a már meglévő (nyitott) feladatok és javaslatok címe – hogy a chat ne javasolja újra. */
export async function openTitles(threadIds: string[]): Promise<Map<string, string[]>> {
  const m = new Map<string, string[]>();
  if (!threadIds.length) return m;
  const rows = await q<{ thread_id: string; title: string }>(
    `SELECT thread_id::text, title FROM task_suggestions WHERE thread_id = ANY($1::uuid[]) AND status IN ('javaslat', 'elvetve')
     UNION ALL SELECT source_ref, title FROM todos WHERE source = 'level' AND source_ref = ANY($2) AND deleted_at IS NULL AND status NOT IN ('kesz', 'elutasitott')`,
    [threadIds, threadIds]);
  for (const r of rows) m.set(r.thread_id, [...(m.get(r.thread_id) ?? []), r.title]);
  return m;
}

export const TaskCheckIngest = z.object({
  checks: z.array(z.object({ providerThreadId: z.string().min(5).max(64), lastMessageId: z.string().max(64).nullable().optional(),
    tasks: z.array(TaskSuggestionSchema).max(MAX_PER_THREAD) })).min(1).max(30),
});
/** A visszamenőleges átnézés eredménye (üres tasks = nincs teendő, de a levelezés átnézett). */
export async function ingestTaskChecks(input: z.infer<typeof TaskCheckIngest>, keyId: string) {
  const results: { providerThreadId: string; ok: boolean; added?: number; skipped?: StoreResult['skipped']; reason?: string }[] = [];
  for (const c of input.checks) {
    const t = await q1<{ id: string; last: string | null; hidden: boolean }>(`SELECT t.id, t.hidden_at IS NOT NULL AS hidden,
        (SELECT m.provider_message_id FROM mail_messages m WHERE m.id = t.last_message_id) AS last FROM mail_threads t WHERE t.provider_thread_id = $1`, [c.providerThreadId]);
    if (!t || t.hidden) { results.push({ providerThreadId: c.providerThreadId, ok: false, reason: 'Ismeretlen vagy elrejtett levelezés.' }); continue; }
    if (c.lastMessageId && t.last && c.lastMessageId !== t.last) { results.push({ providerThreadId: c.providerThreadId, ok: false, reason: 'Közben új levél jött – a következő körben újra megkapod.' }); continue; }
    const r = await storeTaskSuggestions(t.id, c.tasks);
    results.push({ providerThreadId: c.providerThreadId, ok: true, added: r.added, skipped: r.skipped });
  }
  await audit({ action: 'ingest_task_checks', entityType: 'ingest_key', entityId: keyId, details: { threads: input.checks.length, added: results.reduce((s, r) => s + (r.added ?? 0), 0) } });
  return { results };
}

export type Suggestion = { id: string; thread_id: string; thread_title: string; title: string; reason: string; kind: string; priority: string; owner_id: string | null; owner_name: string | null;
  due_on: string | null; due_quote: string | null; created_at: string;
  /** A levelezés, amiből a javaslat jött, még válaszra vár-e (Dani 2026-12-22: „mi az, ami még nincs megválaszolva”). */
  open: boolean };
/** Annyit ad vissza, amennyit a Ma oldal számol (a felső korlát csak védelem). */
export async function listSuggestions(limit = 300): Promise<Suggestion[]> {
  return q<Suggestion>(`SELECT s.id, s.thread_id, coalesce(nullif(t.topic, ''), t.subject) AS thread_title, s.title, s.reason, s.kind, s.priority, s.owner_id, u.name AS owner_name,
      to_char(s.due_on, 'YYYY-MM-DD') AS due_on, s.due_quote, s.created_at, (t.state = 'valaszra_var' OR t.state = 'kesobbre') AS open
    FROM task_suggestions s JOIN mail_threads t ON t.id = s.thread_id LEFT JOIN users u ON u.id = s.owner_id
    WHERE s.status = 'javaslat' AND t.hidden_at IS NULL ORDER BY (t.state IN ('valaszra_var', 'kesobbre')) DESC, (s.priority = 'magas') DESC, s.created_at DESC LIMIT $1`, [limit]);
}
export async function suggestionCount(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM task_suggestions s JOIN mail_threads t ON t.id = s.thread_id WHERE s.status = 'javaslat' AND t.hidden_at IS NULL`))?.n ?? 0;
}

/** Elfogadás: feladat lesz belőle (a felelős az elfogadáskor átírható). Csak egyszer. */
export async function acceptSuggestion(id: string, userId: string, ownerId?: string | null): Promise<string> {
  // előbb lefoglaljuk (két egyidejű elfogadásból csak egy nyer), aztán készül a feladat; hiba esetén visszaáll javaslatra
  const s = await q1<{ thread_id: string; title: string; reason: string; kind: never; priority: never; owner_id: string | null; due_on: string | null; division: Division | null; division_why: string }>(
    `UPDATE task_suggestions SET status = 'elfogadva', decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'javaslat'
     RETURNING thread_id, title, reason, kind, priority, owner_id, to_char(due_on, 'YYYY-MM-DD') AS due_on, division, division_why`, [id, userId]);
  if (!s) throw new ConflictError('DECIDED', 'Nincs ilyen nyitott javaslat (vagy már döntöttek róla).');
  try {
    const todoId = await createTask({ title: s.title, reason: s.reason, kind: s.kind, priority: s.priority, ownerId: ownerId === undefined ? s.owner_id : ownerId,
      due: s.due_on, source: 'level', sourceRef: s.thread_id, divisionHint: s.division, divisionWhy: s.division_why }, userId);
    await q(`UPDATE task_suggestions SET todo_id = $2 WHERE id = $1`, [id, todoId]);
    await audit({ userId, action: 'task_suggestion_accepted', entityType: 'task_suggestion', entityId: id, details: { todoId } });
    return todoId;
  } catch (e) {
    await q(`UPDATE task_suggestions SET status = 'javaslat', decided_by = NULL, decided_at = NULL WHERE id = $1`, [id]);
    throw e;
  }
}
export async function rejectSuggestion(id: string, userId: string) {
  await tx(async (c) => {
    const r = await c.query(`UPDATE task_suggestions SET status = 'elvetve', decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'javaslat' RETURNING id`, [id, userId]);
    if (!r.rowCount) throw new ConflictError('DECIDED', 'Nincs ilyen nyitott javaslat.');
    await audit({ userId, action: 'task_suggestion_rejected', entityType: 'task_suggestion', entityId: id }, c);
  });
}
