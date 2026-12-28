import { recordDecision } from './learning';
import { audit } from './audit';
import { q, q1, tx, type Tx } from './db';
import { computeFinance, type FinanceInputs, type FinanceResult, rankProjects, type RankOutput } from './finance';
import { ConflictError } from './errors';
import { isFreeMailDomain, normDomain } from './email';
import { getFinanceSettings, hourlyCost } from './settings';

export type Ball = 'nalunk' | 'naluk' | 'kulso';
import { BALL_LABEL, EVIDENCE_LABEL, STATUS_LABEL } from './labels';
export { BALL_LABEL, EVIDENCE_LABEL, STATUS_LABEL };

export type Project = {
  id: string; name: string; partner: string | null; kind: 'futo' | 'asztalon'; status: 'aktiv' | 'lezart' | 'archivalt' | 'elvetett';
  phase: string; priority: 'surgos' | 'fontos' | 'alacsony'; internal_owner: string; external_decider: string; ball: Ball;
  next_step: string; next_step_owner: string; next_step_due: string | null; last_activity_at: string; description: string;
  manual_rank: number | null; genre: string; platforms: string[]; business_model: 'premium' | 'f2p'; arctavia_role: string;
  strategic_fit: number | null; deal_probability: number | null; market_evidence: 'nincs' | 'gyenge' | 'kozepes' | 'eros';
  keywords: string[]; partner_domains: string[]; deleted_at: string | null; converted_at: string | null; created_at: string; updated_at: string;
  deal_health: 'rendben' | 'romlik'; deal_issue: string; deal_quote: string; deal_flagged_at: string | null; auto_created: boolean;
};
export type DecisionRow = { id: string; project_id: string; title: string; side: Ball; decider: string; owner: string; due: string | null; status: string; outcome: string; created_at: string; closed_at: string | null };
export type TodoRow = { id: string; project_id: string | null; title: string; owner: string; due_at: string | null; done_at: string | null; created_at: string };
export type EventRow = { id: number; at: string; kind: string; text: string; data: Record<string, unknown>; user_name: string | null; substantive: boolean };

export type ProjectCard = Project & {
  open_decisions: number; next_decision_source?: string | null; next_decision_title: string | null; next_decision_decider: string | null; next_decision_due: string | null; next_decision_side: Ball | null;
  overdue_decisions: number; open_todos: number; overdue_todos: number; thread_count: number; activity_at: string;
};

// ---------------------------------------------------------------------------------------------
// Lekérdezések
// ---------------------------------------------------------------------------------------------
const CARD_SQL = `
  SELECT p.*,
    (SELECT count(*)::int FROM project_decisions d WHERE d.project_id = p.id AND d.status = 'nyitott') AS open_decisions,
    (SELECT count(*)::int FROM project_decisions d WHERE d.project_id = p.id AND d.status = 'nyitott' AND d.due < (now() AT TIME ZONE 'Europe/Budapest')::date) AS overdue_decisions,
    nd.source AS next_decision_source, nd.title AS next_decision_title, nd.decider AS next_decision_decider, nd.due AS next_decision_due, nd.side AS next_decision_side,
    (SELECT count(*)::int FROM todos t WHERE t.project_id = p.id AND t.done_at IS NULL AND t.deleted_at IS NULL) AS open_todos,
    (SELECT count(*)::int FROM todos t WHERE t.project_id = p.id AND t.done_at IS NULL AND t.deleted_at IS NULL AND t.due_at < now()) AS overdue_todos,
    (SELECT count(*)::int FROM mail_threads m WHERE m.project_id = p.id) AS thread_count,
    greatest(p.last_activity_at, (SELECT max(m.last_message_at) FROM mail_threads m WHERE m.project_id = p.id)) AS activity_at
  FROM projects p
  LEFT JOIN LATERAL (SELECT * FROM project_decisions d WHERE d.project_id = p.id AND d.status = 'nyitott' ORDER BY d.due NULLS LAST, d.created_at LIMIT 1) nd ON true`;

export type ProjectFilter = 'aktiv' | 'nalunk' | 'naluk' | 'kulso' | 'lejart' | 'lezart' | 'archivalt' | 'kuka';

export async function listProjects(kind: 'futo' | 'asztalon', filter: ProjectFilter = 'aktiv'): Promise<ProjectCard[]> {
  const where = {
    aktiv: `p.deleted_at IS NULL AND p.status = 'aktiv'`,
    nalunk: `p.deleted_at IS NULL AND p.status = 'aktiv' AND p.ball = 'nalunk'`,
    naluk: `p.deleted_at IS NULL AND p.status = 'aktiv' AND p.ball = 'naluk'`,
    kulso: `p.deleted_at IS NULL AND p.status = 'aktiv' AND p.ball = 'kulso'`,
    lejart: `p.deleted_at IS NULL AND p.status = 'aktiv' AND (p.next_step_due < (now() AT TIME ZONE 'Europe/Budapest')::date
              OR EXISTS (SELECT 1 FROM project_decisions d WHERE d.project_id = p.id AND d.status = 'nyitott' AND d.due < (now() AT TIME ZONE 'Europe/Budapest')::date)
              OR EXISTS (SELECT 1 FROM todos t WHERE t.project_id = p.id AND t.done_at IS NULL AND t.deleted_at IS NULL AND t.due_at < now()))`,
    lezart: `p.deleted_at IS NULL AND p.status IN ('lezart', 'elvetett')`,
    archivalt: `p.deleted_at IS NULL AND p.status = 'archivalt'`,
    kuka: `p.deleted_at IS NOT NULL`,
  }[filter];
  return q<ProjectCard>(`${CARD_SQL} WHERE p.kind = $1 AND ${where}
    ORDER BY CASE p.priority WHEN 'surgos' THEN 0 WHEN 'fontos' THEN 1 ELSE 2 END,
             CASE p.ball WHEN 'nalunk' THEN 0 WHEN 'kulso' THEN 1 ELSE 2 END, coalesce(p.next_step_due, '2999-01-01'), p.name`, [kind]);
}

export async function projectCounts() {
  const r = await q1<Record<string, number>>(`
    SELECT
      count(*) FILTER (WHERE kind = 'futo' AND deleted_at IS NULL AND status = 'aktiv')::int AS futo,
      count(*) FILTER (WHERE kind = 'asztalon' AND deleted_at IS NULL AND status = 'aktiv')::int AS asztalon,
      count(*) FILTER (WHERE deleted_at IS NOT NULL AND kind = 'futo')::int AS kuka_futo,
      count(*) FILTER (WHERE deleted_at IS NOT NULL AND kind = 'asztalon')::int AS kuka_asztalon
    FROM projects`);
  return r ?? { futo: 0, asztalon: 0, kuka_futo: 0, kuka_asztalon: 0 };
}

export async function getProject(id: string) {
  const p = await q1<ProjectCard>(`${CARD_SQL} WHERE p.id = $1`, [id]);
  if (!p) return null;
  const [decisions, todos, events, threads, reminders, finance] = await Promise.all([
    q<DecisionRow>(`SELECT * FROM project_decisions WHERE project_id = $1 ORDER BY status = 'nyitott' DESC, due NULLS LAST, created_at`, [id]),
    q<TodoRow>(`SELECT * FROM todos WHERE project_id = $1 AND deleted_at IS NULL ORDER BY done_at IS NOT NULL, due_at NULLS LAST, created_at`, [id]),
    q<EventRow>(`SELECT e.id, e.at, e.kind, e.text, e.data, e.substantive, u.name AS user_name FROM project_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.project_id = $1 ORDER BY e.at DESC, e.id DESC LIMIT 200`, [id]),
    q<{ id: string; subject: string; state: string; last_message_at: string | null; linked_at: string | null; links: { label: string; url: string }[] }>(`SELECT id, subject, state, last_message_at, linked_at, links FROM mail_threads WHERE project_id = $1 ORDER BY last_message_at DESC NULLS LAST`, [id]),
    q<{ id: string; target_type: string; target_id: string; title: string; next_at: string; recurrence: string; status: string; last_fired_at: string | null }>(
      `SELECT r.* FROM reminders r WHERE r.status <> 'torolve' AND ((r.target_type = 'project' AND r.target_id = $1) OR (r.target_type = 'todo' AND r.target_id IN (SELECT id FROM todos WHERE project_id = $1)))
       ORDER BY r.status = 'aktiv' DESC, r.next_at`, [id]),
    latestFinance(id),
  ]);
  return { project: p, decisions, todos, events, threads, reminders, finance };
}

/**
 * Levél-jog nélkül (Közreműködő / Olvasó) a projektnél sem látszhat levéltartalom (2026-12-17, kódátnézés): a kapcsolt levelek tárgya,
 * a levelekből készült AI-követés bejegyzései (tárgy, idézet) és a levélből jött javaslatok kimaradnak. „Leveleket csak Admin és Csapattag lát.”
 */
export function withoutMail<T extends { threads: unknown[]; events: { data: unknown }[]; decisions?: object[]; todos?: object[] }>(d: T): T {
  const fromMail = (data: unknown) => !!data && typeof data === 'object' && ['threadId', 'messageId', 'quote', 'auto'].some((k) => k in (data as Record<string, unknown>));
  // 2026-12-20 (átnézés): a levélből kiemelt AI-döntés (a partner kérdése) és a levélből lett feladat is levéltartalom
  return { ...d, threads: [], events: d.events.filter((e) => !fromMail(e.data)),
    ...(d.decisions ? { decisions: d.decisions.filter((x) => (x as { source?: string }).source !== 'ai') } : {}),
    ...(d.todos ? { todos: d.todos.filter((x) => (x as { source?: string }).source !== 'level') } : {}) };
}

/** A projektkártyán a levélből kiemelt (AI) döntés kérdése és döntéshozója is levéltartalom (2026-12-28). */
export function cardsWithoutMail<T extends { next_decision_source?: string | null; next_decision_title: string | null; next_decision_decider: string | null }>(items: T[], mail: boolean): T[] {
  return mail ? items : items.map((p) => (p.next_decision_source === 'ai' ? { ...p, next_decision_title: null, next_decision_decider: null } : p));
}

/** Dani 2026-12-19 (A): az üzleti kalkuláció (pénzügyi bemenetek, minimum díj, kockázat, rangsor) csak Admin és Csapattag – 2026-12-20: az olvasó utak is. */
export function withoutFinance<T extends object>(d: T): T {
  return { ...d, finance: null, ...('financeAt' in d ? { financeAt: null, financeVersion: null, rank: null } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Létrehozás, módosítás, állapotok, kuka
// ---------------------------------------------------------------------------------------------
export async function addEvent(c: Tx | null, e: { projectId: string; userId?: string | null; kind: string; text: string; data?: Record<string, unknown>; substantive?: boolean }) {
  const sql = `INSERT INTO project_events (project_id, user_id, kind, text, data, substantive) VALUES ($1,$2,$3,$4,$5,$6)`;
  const params = [e.projectId, e.userId ?? null, e.kind, e.text, JSON.stringify(e.data ?? {}), e.substantive ?? true];
  if (c) await c.query(sql, params); else await q(sql, params);
  if (e.substantive ?? true) {
    const up = `UPDATE projects SET last_activity_at = now() WHERE id = $1`;
    if (c) await c.query(up, [e.projectId]); else await q(up, [e.projectId]);
  }
}

export type ProjectInput = Partial<{
  name: string; partner: string; phase: string; priority: Project['priority']; internal_owner: string; external_decider: string; ball: Ball;
  next_step: string; next_step_owner: string; next_step_due: string | null; description: string; genre: string; platforms: string[];
  business_model: Project['business_model']; arctavia_role: string; strategic_fit: number | null; deal_probability: number | null;
  market_evidence: Project['market_evidence']; keywords: string[]; partner_domains: string[];
}>;
const EDITABLE = ['name', 'partner', 'phase', 'priority', 'internal_owner', 'external_decider', 'ball', 'next_step', 'next_step_owner', 'next_step_due',
  'description', 'genre', 'platforms', 'business_model', 'arctavia_role', 'strategic_fit', 'deal_probability', 'market_evidence', 'keywords', 'partner_domains'] as const;
const FIELD_LABEL: Record<string, string> = {
  name: 'név', partner: 'partner', phase: 'fázis', priority: 'prioritás', internal_owner: 'belső felelős', external_decider: 'külső döntéshozó', ball: 'kinél van',
  next_step: 'következő lépés', next_step_owner: 'következő lépés gazdája', next_step_due: 'határidő', description: 'leírás', genre: 'műfaj', platforms: 'platform',
  business_model: 'üzleti modell', arctavia_role: 'Arctavia-szerep', strategic_fit: 'stratégiai illeszkedés', deal_probability: 'megállapodás esélye',
  market_evidence: 'piaci bizonyíték', keywords: 'kulcsszavak', partner_domains: 'partner domainek',
};

/** Partner domainek egységesítése; ingyenes levelező (gmail stb.) nem lehet partner domain – bárki írhat róla. */
export function cleanPartnerDomains(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const d = normDomain(raw);
    if (!d) continue;
    if (isFreeMailDomain(d)) throw new ConflictError('FREE_DOMAIN', `A(z) ${d} ingyenes levelezőcím, nem lehet partner domain: bárki írhat róla, így minden ilyen levél ehhez a projekthez kerülne.`);
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) throw new ConflictError('BAD_DOMAIN', `A(z) „${d}” nem érvényes domain (pl. studio.hu).`);
    if (!out.includes(d)) out.push(d);
  }
  return out;
}

export async function createProject(kind: 'futo' | 'asztalon', raw: ProjectInput, userId: string | null, opts: { fromThreadId?: string } = {}) {
  if (!raw.name?.trim()) throw new ConflictError('BAD_INPUT', 'A projekt neve kötelező.');
  const name = raw.name;
  const input: ProjectInput = raw.partner_domains ? { ...raw, partner_domains: cleanPartnerDomains(raw.partner_domains) } : raw;
  const id = await tx(async (c) => {
    const cols = ['kind', 'created_by', ...EDITABLE.filter((k) => input[k] !== undefined)];
    const vals = [kind, userId, ...EDITABLE.filter((k) => input[k] !== undefined).map((k) => input[k])];
    const r = await c.query<{ id: string }>(`INSERT INTO projects (${cols.join(',')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, vals);
    const id = r.rows[0].id;
    await addEvent(c, { projectId: id, userId, kind: 'letrehozva', text: kind === 'futo' ? 'Futó projekt létrehozva.' : 'Új lehetőség az Asztalon.' });
    if (opts.fromThreadId) {
      await c.query(`UPDATE mail_threads SET project_id = $2, project_suggestion = NULL, linked_at = now() WHERE id = $1`, [opts.fromThreadId, id]);
      const t = await c.query<{ subject: string }>('SELECT subject FROM mail_threads WHERE id = $1', [opts.fromThreadId]);
      await addEvent(c, { projectId: id, userId, kind: 'level', text: `Levélből létrehozva: „${t.rows[0]?.subject ?? ''}”`, data: { threadId: opts.fromThreadId } });
    }
    await audit({ userId, action: 'project_created', entityType: 'project', entityId: id, details: { kind, fromThreadId: opts.fromThreadId ?? null } }, c);
    return id;
  });
  // tanulás: amit projektnek veszünk fel, az „érdekelt minket”
  await recordDecision({ name, outcome: 'erdekel', source: kind === 'asztalon' ? 'asztalra' : 'futo_projekt', projectId: id, threadId: opts.fromThreadId ?? null }).catch(() => {});
  return id;
}

export async function updateProject(id: string, input: ProjectInput, userId: string) {
  if (input.partner_domains) input = { ...input, partner_domains: cleanPartnerDomains(input.partner_domains) };
  await tx(async (c) => {
    const cur = (await c.query<Project>('SELECT * FROM projects WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!cur) throw new ConflictError('NOT_FOUND', 'Nincs ilyen projekt.');
    if (cur.deleted_at) throw new ConflictError('DELETED', 'A projekt a kukában van – előbb állítsd vissza.');
    const changed = EDITABLE.filter((k) => input[k] !== undefined && JSON.stringify(input[k] ?? null) !== JSON.stringify((cur as Record<string, unknown>)[k] ?? null));
    if (!changed.length) return;
    if (changed.includes('name') && !input.name?.trim()) throw new ConflictError('BAD_INPUT', 'A projekt neve nem lehet üres.');
    await c.query(`UPDATE projects SET ${changed.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...changed.map((k) => input[k])]);
    const desc = changed.map((k) => {
      const v = input[k];
      const shown = k === 'ball' ? BALL_LABEL[v as Ball] : Array.isArray(v) ? v.join(', ') : v === null || v === '' ? '—' : String(v);
      return `${FIELD_LABEL[k]}: ${shown}`;
    }).join('; ');
    const substantive = changed.some((k) => ['ball', 'phase', 'next_step', 'next_step_due', 'external_decider', 'priority'].includes(k));
    await addEvent(c, { projectId: id, userId, kind: 'allapot', text: desc, data: { changed }, substantive });
  });
}

export async function setStatus(id: string, status: Project['status'], userId: string) {
  await tx(async (c) => {
    const cur = (await c.query<Project>('SELECT * FROM projects WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!cur) throw new ConflictError('NOT_FOUND', 'Nincs ilyen projekt.');
    await c.query(`UPDATE projects SET status = $2, updated_at = now() WHERE id = $1`, [id, status]);
    await addEvent(c, { projectId: id, userId, kind: 'allapot', text: `Állapot: ${STATUS_LABEL[status]}` });
    if (status !== 'aktiv') await c.query(`UPDATE reminders SET status = 'torolve', updated_at = now() WHERE status = 'aktiv' AND target_type = 'project' AND target_id = $1`, [id]);
  });
  if (status === 'elvetett') {
    const p = await q1<{ name: string }>(`SELECT name FROM projects WHERE id = $1`, [id]);
    if (p) await recordDecision({ name: p.name, outcome: 'elutasit', source: 'elvetve', projectId: id }).catch(() => {});
  }
}

/** Törlés: visszaállítható kukába. A kapcsolt levelezés megmarad (a szálak hivatkozása nem törlődik). */
export async function trashProject(id: string, userId: string) {
  await tx(async (c) => {
    const r = await c.query(`UPDATE projects SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL`, [id]);
    if (!r.rowCount) throw new ConflictError('NOT_FOUND', 'Nincs ilyen (nem törölt) projekt.');
    await c.query(`UPDATE reminders SET status = 'torolve', updated_at = now() WHERE status = 'aktiv' AND (
      (target_type = 'project' AND target_id = $1) OR (target_type = 'todo' AND target_id IN (SELECT id FROM todos WHERE project_id = $1)))`, [id]);
    await addEvent(c, { projectId: id, userId, kind: 'torolve', text: 'Kukába helyezve (visszaállítható). A kapcsolt levelek megmaradtak.', substantive: false });
    await audit({ userId, action: 'project_trashed', entityType: 'project', entityId: id }, c);
  });
}
export async function restoreProject(id: string, userId: string) {
  await tx(async (c) => {
    const r = await c.query(`UPDATE projects SET deleted_at = NULL, updated_at = now() WHERE id = $1 AND deleted_at IS NOT NULL`, [id]);
    if (!r.rowCount) throw new ConflictError('NOT_FOUND', 'A projekt nincs a kukában.');
    await addEvent(c, { projectId: id, userId, kind: 'visszaallitva', text: 'Visszaállítva a kukából. (A törléskor leállított emlékeztetőket újra be kell állítani.)' });
    await audit({ userId, action: 'project_restored', entityType: 'project', entityId: id }, c);
  });
}

/** Asztalon → futó projekt, csak kifejezett jóváhagyással (a felület külön megerősítést kér). */
export async function convertToRunning(id: string, userId: string) {
  await tx(async (c) => {
    const cur = (await c.query<Project>('SELECT * FROM projects WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!cur || cur.deleted_at) throw new ConflictError('NOT_FOUND', 'Nincs ilyen projekt.');
    if (cur.kind !== 'asztalon') throw new ConflictError('NOT_DESK', 'Ez már futó projekt.');
    await c.query(`UPDATE projects SET kind = 'futo', status = 'aktiv', converted_at = now(), manual_rank = NULL, updated_at = now() WHERE id = $1`, [id]);
    await addEvent(c, { projectId: id, userId, kind: 'atalakitva', text: 'Jóváhagyva: az Asztalonról futó projekt lett.' });
    await audit({ userId, action: 'project_converted', entityType: 'project', entityId: id }, c);
  });
  const p = await q1<{ name: string }>(`SELECT name FROM projects WHERE id = $1`, [id]);
  if (p) await recordDecision({ name: p.name, outcome: 'erdekel', source: 'futo_projekt', projectId: id }).catch(() => {});
}

/** Asztalon kézi rangsor: egy hellyel feljebb/lejjebb. */
/** Kézi sorrend: a képernyőn látott sorrendből (order) indul, így a „fel/le” azt mozgatja, amit a felhasználó lát. */
export async function moveRank(id: string, dir: 'fel' | 'le', userId: string, order?: string[]) {
  await tx(async (c) => {
    const db = (await c.query<{ id: string }>(`SELECT id FROM projects WHERE kind = 'asztalon' AND status = 'aktiv' AND deleted_at IS NULL ORDER BY manual_rank NULLS LAST, created_at FOR UPDATE`)).rows.map((r) => r.id);
    const same = order && order.length === db.length && new Set(order).size === db.length && order.every((x) => db.includes(x));
    if (order && !same) throw new ConflictError('STALE_LIST', 'A lista közben megváltozott – frissítsd az oldalt.');
    const list = same ? [...order!] : db;
    const i = list.indexOf(id);
    if (i < 0) throw new ConflictError('NOT_FOUND', 'Nincs ilyen aktív lehetőség.');
    const j = dir === 'fel' ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    for (let k = 0; k < list.length; k++) await c.query('UPDATE projects SET manual_rank = $2 WHERE id = $1', [list[k], k + 1]);
    await addEvent(c, { projectId: id, userId, kind: 'allapot', text: `Kézi rangsor: ${j + 1}. hely`, substantive: false });
  });
}

// ---------------------------------------------------------------------------------------------
// Jegyzet, döntés, teendő
// ---------------------------------------------------------------------------------------------
export async function addNote(projectId: string, text: string, userId: string) {
  if (!text.trim()) throw new ConflictError('BAD_INPUT', 'Üres jegyzet.');
  await addEvent(null, { projectId, userId, kind: 'jegyzet', text: text.trim() });
}

export async function addDecision(projectId: string, d: { title: string; side: Ball; decider: string; owner: string; due: string | null }, userId: string) {
  if (!d.title.trim()) throw new ConflictError('BAD_INPUT', 'Add meg, miről kell dönteni.');
  await tx(async (c) => {
    await c.query(`INSERT INTO project_decisions (project_id, title, side, decider, owner, due) VALUES ($1,$2,$3,$4,$5,$6)`,
      [projectId, d.title.trim(), d.side, d.decider.trim(), d.owner.trim(), d.due || null]);
    await addEvent(c, { projectId, userId, kind: 'dontes', text: `Új nyitott döntés: ${d.title.trim()}${d.decider ? ` – döntéshozó: ${d.decider}` : ''}${d.due ? ` – határidő: ${d.due}` : ''}` });
  });
}

export async function closeDecision(id: string, status: 'eldontve' | 'elvetve', outcome: string, userId: string) {
  await tx(async (c) => {
    const d = (await c.query<DecisionRow>(`UPDATE project_decisions SET status = $2, outcome = $3, closed_at = now() WHERE id = $1 AND status = 'nyitott' RETURNING *`, [id, status, outcome.trim()])).rows[0];
    if (!d) throw new ConflictError('NOT_FOUND', 'Nincs ilyen nyitott döntés.');
    await addEvent(c, { projectId: d.project_id, userId, kind: 'dontes', text: `${status === 'eldontve' ? 'Döntés született' : 'Döntés elvetve'}: ${d.title}${outcome.trim() ? ` – ${outcome.trim()}` : ''}` });
  });
}

export async function addTodo(t: { projectId: string | null; title: string; owner: string; dueAt: string | null }, userId: string) {
  if (!t.title.trim()) throw new ConflictError('BAD_INPUT', 'Üres teendő.');
  const r = await q<{ id: string }>(`INSERT INTO todos (project_id, title, owner, due_at, created_by, source, owner_id) VALUES ($1,$2,$3,$4,$5, 'projekt',
      (SELECT CASE WHEN count(*) = 1 THEN min(id::text)::uuid END FROM users WHERE $3 <> '' AND active AND role IN ('admin', 'csapattag') AND (lower(name) = lower($3) OR lower(email) = lower($3)))) RETURNING id`,
    [t.projectId, t.title.trim(), t.owner.trim(), t.dueAt || null, userId]);
  await q(`INSERT INTO todo_events (todo_id, user_id, kind, to_value) VALUES ($1, $2, 'letrehozva', $3)`, [r[0].id, userId, t.title.trim()]);
  if (t.projectId) await addEvent(null, { projectId: t.projectId, userId, kind: 'teendo', text: `Új teendő: ${t.title.trim()}`, substantive: false });
  return r[0].id;
}

export async function setTodo(id: string, patch: { done?: boolean; title?: string; dueAt?: string | null; owner?: string; deleted?: boolean }, userId: string) {
  await tx(async (c) => {
    const t = (await c.query<TodoRow & { deleted_at: string | null }>('SELECT * FROM todos WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!t || t.deleted_at) throw new ConflictError('NOT_FOUND', 'Nincs ilyen teendő.');
    if (patch.deleted) {
      await c.query('UPDATE todos SET deleted_at = now() WHERE id = $1', [id]);
      await c.query(`UPDATE reminders SET status = 'torolve' WHERE target_type = 'todo' AND target_id = $1 AND status = 'aktiv'`, [id]);
    } else {
      // a közös feladatkezelő (16.1) státusza a pipával együtt mozog: kész ↔ (ha eddig kész volt) új
      await c.query(`UPDATE todos SET done_at = CASE WHEN $2::boolean IS NULL THEN done_at WHEN $2 THEN coalesce(done_at, now()) ELSE NULL END,
                     status = CASE WHEN $2::boolean IS NULL THEN status WHEN $2 THEN 'kesz' WHEN status = 'kesz' THEN 'uj' ELSE status END,
                     title = coalesce($3, title), due_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE due_at END, owner = coalesce($6, owner), updated_at = now() WHERE id = $1`,
        [id, patch.done ?? null, patch.title?.trim() || null, patch.dueAt !== undefined, patch.dueAt ?? null, patch.owner ?? null]);
      if (patch.done) await c.query(`UPDATE reminders SET status = 'lefutott' WHERE target_type = 'todo' AND target_id = $1 AND status = 'aktiv'`, [id]);
      if (patch.done !== undefined && patch.done !== !!t.done_at)
        await c.query(`INSERT INTO todo_events (todo_id, user_id, kind, from_value, to_value) VALUES ($1, $2, 'statusz', $3, $4)`, [id, userId, t.done_at ? 'kesz' : 'uj', patch.done ? 'kesz' : 'uj']);
    }
    if (t.project_id && (patch.done || patch.deleted))
      await addEvent(c, { projectId: t.project_id, userId, kind: 'teendo', text: `${patch.deleted ? 'Teendő törölve' : 'Teendő kész'}: ${t.title}`, substantive: !!patch.done });
  });
}

// ---------------------------------------------------------------------------------------------
// Pénzügyi elemzés (verziózva) + rangsor
// ---------------------------------------------------------------------------------------------
export async function latestFinance(projectId: string) {
  return q1<{ id: string; version: number; inputs: FinanceInputs; created_at: string }>(
    `SELECT id, version, inputs, created_at FROM finance_versions WHERE project_id = $1 ORDER BY version DESC LIMIT 1`, [projectId]);
}

export async function saveFinance(projectId: string, inputs: FinanceInputs, userId: string, expectedVersion: number | null) {
  return tx(async (c) => {
    await c.query('SELECT id FROM projects WHERE id = $1 FOR UPDATE', [projectId]);
    const cur = (await c.query<{ version: number }>('SELECT max(version) AS version FROM finance_versions WHERE project_id = $1', [projectId])).rows[0]?.version ?? null;
    if ((cur ?? null) !== expectedVersion) throw new ConflictError('VERSION_CONFLICT', 'Az elemzést közben más módosította. Frissítsd az oldalt.');
    const v = (cur ?? 0) + 1;
    await c.query(`INSERT INTO finance_versions (project_id, version, inputs, created_by) VALUES ($1,$2,$3,$4)`, [projectId, v, JSON.stringify(inputs), userId]);
    await addEvent(c, { projectId, userId, kind: 'elemzes', text: `Bevétel- és díjszámítás frissítve (${v}. verzió).`, substantive: false });
    return v;
  });
}

export async function financeDefaults() {
  const s = await getFinanceSettings();
  return { settings: s, defaults: { hourlyCostHuf: hourlyCost(s), platformFeePct: s.platformFeePct, targetMarginPct: s.targetMarginPct, companyMinFeeHuf: s.companyMinFeeHuf } };
}

export type DeskItem = ProjectCard & { finance: FinanceResult | null; financeAt: string | null; financeVersion: number | null; rank: RankOutput | null; stale: boolean };

/** Asztalon lista: pénzügyi eredmény + súlyozott rangsor + kézi sorrend. */
export async function deskList(filter: ProjectFilter = 'aktiv'): Promise<DeskItem[]> {
  const items = await listProjects('asztalon', filter);
  const { settings, defaults } = await financeDefaults();
  const withFin = await Promise.all(items.map(async (p) => {
    const f = await latestFinance(p.id);
    return { p, f, res: f ? computeFinance(f.inputs, defaults, p.market_evidence) : null };
  }));
  const ranks = rankProjects(withFin.filter((x) => x.res).map((x) => ({
    id: x.p.id, finance: x.res!, hours: x.f?.inputs.plannedHours ?? null, strategicFit: x.p.strategic_fit, dealProbability: x.p.deal_probability,
  })), settings.weights);
  const byId = new Map(ranks.map((r) => [r.id, r]));
  const out = withFin.map(({ p, f, res }) => ({
    ...p, finance: res, financeAt: f?.created_at ?? null, financeVersion: f?.version ?? null, rank: byId.get(p.id) ?? null,
    stale: !!f && Date.now() - new Date(f.created_at).getTime() > 30 * 864e5,
  }));
  // kézi sorrend elsőbbséget élvez; ahol nincs, ott a pontszám dönt
  return out.sort((a, b) => (a.manual_rank ?? 1e9) - (b.manual_rank ?? 1e9) || (b.rank?.score ?? -1) - (a.rank?.score ?? -1));
}

// ---------------------------------------------------------------------------------------------
// Levelek fül „Döntésre vár” blokkja
// ---------------------------------------------------------------------------------------------
export async function dueToday() {
  const decisions = await q<{ id: string; title: string; decider: string; due: string; side: Ball; project_id: string; project_name: string }>(`
    SELECT d.id, d.title, d.decider, d.due, d.side, p.id AS project_id, p.name AS project_name
    FROM project_decisions d JOIN projects p ON p.id = d.project_id
    WHERE d.status = 'nyitott' AND p.deleted_at IS NULL AND p.status = 'aktiv' AND d.due <= (now() AT TIME ZONE 'Europe/Budapest')::date
    ORDER BY d.due, p.name LIMIT 10`);
  const c = await q1<{ todos: number; decisions: number }>(`
    SELECT (SELECT count(*)::int FROM todos t LEFT JOIN projects p ON p.id = t.project_id
            WHERE t.done_at IS NULL AND t.deleted_at IS NULL AND t.due_at < now() AND (p.id IS NULL OR p.deleted_at IS NULL)) AS todos,
           (SELECT count(*)::int FROM project_decisions d JOIN projects p ON p.id = d.project_id
            WHERE d.status = 'nyitott' AND p.deleted_at IS NULL AND d.due < (now() AT TIME ZONE 'Europe/Budapest')::date) AS decisions`);
  return { decisions, overdueTodos: c?.todos ?? 0, overdueDecisions: c?.decisions ?? 0 };
}

// ---------------------------------------------------------------------------------------------
// AI-javaslatok a projekt állapotára (3. fázis) – csak elfogadással módosítanak
// ---------------------------------------------------------------------------------------------
export type SuggestionRow = { id: string; project_id: string; thread_id: string | null; changes: Record<string, string>; reason: string; status: string; created_at: string; subject: string | null };
const SUGG_FIELDS = ['ball', 'next_step', 'next_step_owner', 'next_step_due', 'external_decider'] as const;

export async function openSuggestions(projectId?: string) {
  return q<SuggestionRow & { project_name: string }>(`
    SELECT s.*, t.subject, p.name AS project_name FROM project_suggestions s
    JOIN projects p ON p.id = s.project_id LEFT JOIN mail_threads t ON t.id = s.thread_id
    WHERE s.status = 'nyitott' AND p.deleted_at IS NULL ${projectId ? 'AND s.project_id = $1' : ''} ORDER BY s.created_at DESC`, projectId ? [projectId] : []);
}

export async function decideSuggestion(id: string, accept: boolean, userId: string) {
  const s = await q1<SuggestionRow>(`SELECT * FROM project_suggestions WHERE id = $1`, [id]);
  if (!s || s.status !== 'nyitott') throw new ConflictError('NOT_OPEN', 'Ez a javaslat már nem nyitott (elfogadták, elvetették, vagy újabb levél érkezett).');
  // előbb lefoglaljuk (párhuzamos koppintásnál csak egyszer fut le), utána alkalmazzuk
  const r = await q(`UPDATE project_suggestions SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1 AND status = 'nyitott' RETURNING id`, [id, accept ? 'elfogadva' : 'elvetve', userId]);
  if (!r.length) throw new ConflictError('NOT_OPEN', 'Ez a javaslat közben lezárult.');
  if (accept) {
    const input: ProjectInput = {};
    for (const k of SUGG_FIELDS) {
      const v = s.changes[k];
      if (typeof v !== 'string') continue;
      if (k === 'ball' && !['nalunk', 'naluk', 'kulso'].includes(v)) continue;
      if (k === 'next_step_due' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) continue;
      (input as Record<string, unknown>)[k] = v.slice(0, 1000);
    }
    try { await updateProject(s.project_id, input, userId); }
    catch (e) { await q(`UPDATE project_suggestions SET status = 'nyitott', decided_by = NULL, decided_at = NULL WHERE id = $1`, [id]); throw e; }
  }
  await addEvent(null, { projectId: s.project_id, userId, kind: 'allapot', text: accept ? 'Levél alapján javasolt módosítás elfogadva.' : 'Levél alapján javasolt módosítás elvetve.', substantive: false });
}
