import { q, q1, tx } from './db';
import { audit } from './audit';
import { ConflictError } from './errors';
import { maskKeys } from './keys';
import type { Division } from './division-util';

/**
 * 16.1 Központi feladatkezelő – egy közös feladat-adatmodell (a `todos` tábla bővítve, migráció 043).
 * Nézetek: „Nekem” (rám osztott, nyitott), „Csapat” (minden nyitott), „Elakadt” (blokkolt, lejárt, vagy nyitott feladatra vár).
 * Minden változás eseménynaplóba kerül (todo_events, csak hozzáírás). Feladat soha nem küld levelet, és nem értesít minden
 * eseményről külön (a leírás: „ne legyen minden eseményből külön push”).
 */
export const STATUSES = ['uj', 'folyamatban', 'review', 'blokkolt', 'kesz', 'elutasitott'] as const;
export type TaskStatus = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<TaskStatus, string> = { uj: 'Új', folyamatban: 'Folyamatban', review: 'Átnézésre', blokkolt: 'Blokkolt', kesz: 'Kész', elutasitott: 'Elutasítva' };
export const PRIORITIES = ['magas', 'kozepes', 'alacsony'] as const;
export type TaskPriority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<TaskPriority, string> = { magas: 'Magas', kozepes: 'Közepes', alacsony: 'Alacsony' };
export const KINDS = ['feladat', 'adatbekeres', 'qa', 'bug', 'fejlesztesi_javaslat', 'dontes_elokeszites'] as const;
export type TaskKind = (typeof KINDS)[number];
export const KIND_LABEL: Record<TaskKind, string> = { feladat: 'Feladat', adatbekeres: 'Adatbekérés', qa: 'Teszt', bug: 'Hiba (bug)', fejlesztesi_javaslat: 'Fejlesztési javaslat', dontes_elokeszites: 'Döntés-előkészítés' };
export const SOURCE_LABEL: Record<string, string> = { kezi: 'kézi', level: 'levél', projekt: 'projekt', versenytars: 'versenytárs-elemzés', qa: 'Teszt', chat: 'chat', social: 'Social', hang: 'hangasszisztens' };
export const VIEWS = ['nekem', 'csapat', 'elakadt'] as const;
export type TaskView = (typeof VIEWS)[number];

/**
 * Félretett feladat (Dani 2026-12-28, elakadt finanszírozási döntés): amiről most nem lehet dönteni, az ne álljon a teendők között, és magától jöjjön vissza.
 *  - 'teszt': levélből lett döntés egy játékról, amelynek a tesztje épp folyik → a beküldött teszt után jön vissza
 *  - 'build': a legutóbbi teszt után javított build / újrateszt kell → a fejlesztő következő levelére jön vissza
 *  - 'kezi': ember tette félre → új levélre vagy beküldött tesztre jön vissza
 * Aláírandó irat, szerződés, NDA soha nem kerül félre magától (határideje, jogi súlya lehet). Kézzel visszavett feladatot az app nem tesz félre újra.
 */
const TASK_THREAD = `CASE WHEN t.source = 'level' AND t.source_ref ~ '^[0-9a-f-]{36}$' THEN t.source_ref::uuid END`;
const DECISION_TASK = `(t.kind = 'dontes_elokeszites' OR t.title ~* '(^|[^[:alpha:]])(dönt|döntsd|dönts|döntés|te döntesz)')`;
const LEGAL_TASK = `t.title ~* '(nda|szerződ|titoktart|kizárólag|aláír|contract|agreement)'`;
export const PARK_WHY = `(CASE
    WHEN t.source <> 'level' OR t.status IN ('kesz', 'elutasitott') THEN NULL
    WHEN t.parked_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM mail_messages pm WHERE pm.thread_id = ${TASK_THREAD} AND pm.direction = 'in' AND pm.created_at > t.parked_at)
      AND NOT EXISTS (SELECT 1 FROM mail_threads pt JOIN qa_assignments pa ON pa.game_id = pt.game_id JOIN qa_reports pr ON pr.assignment_id = pa.id WHERE pt.id = ${TASK_THREAD} AND pr.created_at > t.parked_at) THEN 'kezi'
    WHEN t.unparked_at IS NULL AND ${DECISION_TASK} AND NOT ${LEGAL_TASK} THEN (
      SELECT CASE WHEN pa.status IN ('assigned', 'in_progress') THEN 'teszt'
                  WHEN pa.status = 'retest_required' AND NOT EXISTS (SELECT 1 FROM mail_messages pm JOIN mail_threads px ON px.id = pm.thread_id
                    WHERE px.game_id = pt.game_id AND pm.direction = 'in' AND pm.created_at > coalesce(pa.reviewed_at, pa.updated_at)) THEN 'build' END
        FROM mail_threads pt JOIN qa_assignments pa ON pa.game_id = pt.game_id AND pa.status <> 'cancelled' WHERE pt.id = ${TASK_THREAD} ORDER BY pa.created_at DESC LIMIT 1)
  END)`;
/** A félretétel naplósorai – a Tesztelőnek nem üzenet (tester-tasks.ts). */
export const PARK_NOTES = { be: 'Félretéve: új levélre vagy beküldött tesztre magától visszajön.', vissza: 'Visszavéve a várakozók közül.' };
export type ParkWhy = 'kezi' | 'teszt' | 'build';

/** Hol tart a feladat (Dani 2026-12-22): kiosztásra vár → divíziónál → kész, vagy elakadva emberre vár; „var”: félretéve (2026-12-28). */
export const FLOWS = ['kiosztas', 'divizio', 'ember', 'var', 'kesz'] as const;
export type TaskFlow = (typeof FLOWS)[number];
/** A `todos t` sorából számolva – nincs külön állapotmező, ami eltérhetne a felelőstől vagy a státusztól. */
export const FLOW = `(CASE WHEN t.status IN ('kesz', 'elutasitott') THEN 'kesz'
    WHEN t.division IS NOT NULL AND t.result_at IS NULL AND t.status <> 'blokkolt' AND t.owner_id IS NULL AND t.owner = '' THEN 'divizio'
    WHEN ${PARK_WHY} IS NOT NULL THEN 'var' WHEN t.status = 'blokkolt' OR t.owner_id IS NOT NULL OR t.owner <> '' THEN 'ember' ELSE 'kiosztas' END)`;
/** A „Kész” nézet ennyi napot mutat. */
export const DONE_DAYS = 30;

export type Task = {
  flow: TaskFlow; division: Division | null; division_hint: Division | null; division_why: string; assigned_at: string | null;
  result: string; result_sources: { url: string; quote: string }[]; result_at: string | null;
  /** Levélből jött feladatnál: a levél még válaszra vár-e (null = nem levélből jött). */
  mail_open: boolean | null;
  /** miért van félretéve (csak a „Várakozik” nézetben) */
  park_why: ParkWhy | null;
  id: string; title: string; reason: string; kind: TaskKind; source: string; source_ref: string | null;
  project_id: string | null; project_name: string | null; owner_id: string | null; owner_name: string | null; owner_text: string;
  priority: TaskPriority; status: TaskStatus; blocked_reason: string | null; due_at: string | null; overdue: boolean;
  depends_on: string | null; depends_title: string | null; depends_open: boolean;
  est_hours: number | null; actual_hours: number | null; created_at: string; updated_at: string; done_at: string | null; created_by_name: string | null;
};

const OPEN = `t.status NOT IN ('kesz', 'elutasitott')`;
const SELECT = `SELECT t.id, t.title, t.reason, t.kind, t.source, t.source_ref, t.project_id, p.name AS project_name, t.owner_id, ou.name AS owner_name, t.owner AS owner_text,
    t.priority, t.status, t.blocked_reason, t.due_at, (t.due_at < now() AND ${OPEN}) AS overdue,
    t.depends_on, dt.title AS depends_title, (dt.id IS NOT NULL AND dt.status NOT IN ('kesz', 'elutasitott') AND dt.deleted_at IS NULL) AS depends_open,
    t.est_hours::float AS est_hours, t.actual_hours::float AS actual_hours, t.created_at, t.updated_at, t.done_at, cu.name AS created_by_name,
    ${FLOW} AS flow, ${PARK_WHY} AS park_why, t.division, t.division_hint, t.division_why, t.assigned_at, t.result, t.result_sources, t.result_at, (mt.state IN ('valaszra_var', 'kesobbre')) AS mail_open
  FROM todos t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN users ou ON ou.id = t.owner_id LEFT JOIN users cu ON cu.id = t.created_by
  LEFT JOIN todos dt ON dt.id = t.depends_on LEFT JOIN mail_threads mt ON mt.id = CASE WHEN t.source = 'level' AND t.source_ref ~ '^[0-9a-f-]{36}$' THEN t.source_ref::uuid END
  WHERE t.deleted_at IS NULL AND (p.id IS NULL OR p.deleted_at IS NULL)`;
const ORDER = `ORDER BY (t.priority = 'magas') DESC, (t.due_at < now()) DESC, t.due_at NULLS LAST, (t.priority = 'kozepes') DESC, t.created_at`;

/** 2026-12-20 (átnézés): a levélből lett feladat indoklása a levél tartalmát foglalja össze – levél-jog nélkül csak a cím látszik („Leveleket csak Admin és Csapattag lát”). */
export function maskMailTask<T extends { source: string; reason: string; source_ref: string | null; result: string; division_why: string; blocked_reason: string | null }>(t: T, mail: boolean): T {
  return mail || t.source !== 'level' ? t : { ...t, reason: '', source_ref: null, result: '', division_why: '', blocked_reason: t.blocked_reason ? 'Levélhez tartozó ok – csak Admin és Csapattag látja.' : null };
}

export async function listTasks(view: TaskView, userId: string): Promise<Task[]> {
  if (view === 'nekem') return q<Task>(`${SELECT} AND ${OPEN} AND ${FLOW} <> 'var' AND t.owner_id = $1 ${ORDER}`, [userId]);
  if (view === 'elakadt') return q<Task>(`${SELECT} AND ${OPEN} AND (t.status = 'blokkolt' OR t.due_at < now()
      OR (dt.id IS NOT NULL AND dt.status NOT IN ('kesz', 'elutasitott') AND dt.deleted_at IS NULL)) ${ORDER}`);
  return q<Task>(`${SELECT} AND ${OPEN} ${ORDER}`);
}

/** A nézetek darabszáma (fülek) + a nemrég lezártak (7 nap). */
export async function taskCounts(userId: string) {
  return (await q1<{ nekem: number; nekem_lejart: number; csapat: number; elakadt: number }>(`
    SELECT count(*) FILTER (WHERE t.owner_id = $1)::int AS nekem,
           count(*) FILTER (WHERE t.owner_id = $1 AND t.due_at < now())::int AS nekem_lejart,
           count(*)::int AS csapat,
           count(*) FILTER (WHERE t.status = 'blokkolt' OR t.due_at < now()
             OR EXISTS (SELECT 1 FROM todos d WHERE d.id = t.depends_on AND d.deleted_at IS NULL AND d.status NOT IN ('kesz', 'elutasitott')))::int AS elakadt
    FROM todos t LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.deleted_at IS NULL AND (p.id IS NULL OR p.deleted_at IS NULL) AND ${OPEN} AND ${FLOW} <> 'var'`, [userId]))!;
}

/** Egy kiosztási nézet feladatai. „Emberre vár”: elöl a sajátjaim. */
export async function listFlow(flow: TaskFlow, userId: string): Promise<Task[]> {
  if (flow === 'kesz') return q<Task>(`${SELECT} AND ${FLOW} = 'kesz' AND t.updated_at > now() - make_interval(days => $1) ORDER BY t.updated_at DESC LIMIT 200`, [DONE_DAYS]);
  if (flow === 'ember') return q<Task>(`${SELECT} AND ${FLOW} = 'ember' ORDER BY (t.owner_id = $1) DESC NULLS LAST, ${ORDER.slice('ORDER BY '.length)}`, [userId]);
  return q<Task>(`${SELECT} AND ${FLOW} = $1 ${ORDER}`, [flow]);
}
export async function flowCounts(): Promise<Record<TaskFlow, number>> {
  const rows = await q<{ flow: TaskFlow; n: number }>(`SELECT ${FLOW} AS flow, count(*)::int AS n FROM todos t LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.deleted_at IS NULL AND (p.id IS NULL OR p.deleted_at IS NULL) AND (t.status NOT IN ('kesz', 'elutasitott') OR t.updated_at > now() - make_interval(days => $1)) GROUP BY 1`, [DONE_DAYS]);
  const out: Record<TaskFlow, number> = { kiosztas: 0, divizio: 0, ember: 0, var: 0, kesz: 0 };
  for (const r of rows) out[r.flow] = r.n;
  return out;
}

export async function recentlyClosed(limit = 20): Promise<Task[]> {
  return q<Task>(`${SELECT} AND t.status IN ('kesz', 'elutasitott') AND t.updated_at > now() - interval '7 days' ORDER BY t.updated_at DESC LIMIT $1`, [limit]);
}

export async function taskById(id: string): Promise<Task | null> {
  return q1<Task>(`${SELECT} AND t.id = $1`, [id]);
}

export type TaskEvent = { id: number; kind: string; from_value: string | null; to_value: string | null; note: string; at: string; user_name: string | null };
export async function taskEvents(id: string): Promise<TaskEvent[]> {
  return q<TaskEvent>(`SELECT e.id, e.kind, e.from_value, e.to_value, e.note, e.at, u.name AS user_name FROM todo_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.todo_id = $1 ORDER BY e.at, e.id`, [id]);
}

export type Assignee = { id: string; name: string; role: string };
/** Kinek osztható feladat: aktív Admin és Csapattag (a projektekhez írási joguk van). */
export async function assignees(): Promise<Assignee[]> {
  return q<Assignee>(`SELECT id, name, role FROM users WHERE active AND role IN ('admin', 'csapattag') ORDER BY role = 'admin' DESC, name`);
}
/** Kiosztáskor választható emberek: a fentiek + a Tesztelők (Dani 2026-12-28: „Igen”). A Tesztelő csak a saját feladatát látja, a Tesztelés oldalán (tester-tasks.ts);
 *  levélhez, közösségi fiókhoz, elakadt divízióhoz tartozó felelős továbbra is csak az assignees() egyike lehet. */
export async function taskPeople(): Promise<Assignee[]> {
  return q<Assignee>(`SELECT id, name, role FROM users WHERE active AND role IN ('admin', 'csapattag', 'tesztelo') ORDER BY role = 'admin' DESC, role = 'tesztelo', name`);
}
/** Levélből / projektből lett döntés a Tesztelőnél zsákutca: a levelet nem látja, kulcsot sem kap hozzá (Dani 2026-12-29). Kézzel írt feladat továbbra is adható neki. */
export const isDecisionTask = (t: { kind?: string; title: string; source?: string }) => !['kezi', 'hang'].includes(t.source ?? 'kezi') && (t.kind === 'dontes_elokeszites' || /(^|[^\p{L}])(dönt|döntsd|dönts|döntés|te döntesz)/iu.test(t.title));
export const TESTER_NO_DECISION = 'Ez a levélből lett döntés nem a Tesztelőé: a levelet nem látja. Ha a játékot kell kipróbálni, a Tesztelés oldalon oszd ki, builddel vagy kulccsal.';
async function checkOwner(ownerId: string | null, task?: { kind?: string; title: string; source?: string }) {
  if (!ownerId) return;
  if (!(await q1(`SELECT 1 FROM users WHERE id = $1 AND active AND role IN ('admin', 'csapattag', 'tesztelo')`, [ownerId])))
    throw new ConflictError('BAD_OWNER', 'Feladatot csak aktív Admin, Csapattag vagy Tesztelő kaphat.');
  if (task && isDecisionTask(task) && await q1(`SELECT 1 FROM users WHERE id = $1 AND role = 'tesztelo'`, [ownerId])) throw new ConflictError('TESTER_DECISION', TESTER_NO_DECISION);
}
export const TESTER_TASKS_URL = '/teszteles#feladataim';
/** A Tesztelő a Feladatok oldalt nem látja, ezért értesítést kap. Az értesítésben csak a cím van; hibája a feladatot nem érinti. */
export async function tellTester(ownerId: string | null | undefined, heading: string, titles: string[]) {
  if (!ownerId || !titles.length) return;
  try {
    if (!(await q1(`SELECT 1 FROM users WHERE id = $1 AND active AND role = 'tesztelo'`, [ownerId]))) return;
    const { notifyUsers } = await import('./qa');
    await notifyUsers([ownerId], heading, titles.slice(0, 3).map(maskKeys).join(' · '), TESTER_TASKS_URL);
  } catch (e) { console.error('Tesztelő értesítése nem sikerült:', (e as Error).message); }
}
export const newTasksHeading = (n: number) => (n === 1 ? 'Új feladatod van' : `${n} új feladatod van`);
const dayOk = (s: string | null | undefined) => s === null || s === undefined || /^\d{4}-\d{2}-\d{2}$/.test(s);
/** A nap végén (Budapest) jár le. */
const dueTs = (d: string | null | undefined) => (d ? `${d} 23:59:59 Europe/Budapest` : null);

export type NewTask = { title: string; reason?: string; kind?: TaskKind; priority?: TaskPriority; ownerId?: string | null; due?: string | null;
  projectId?: string | null; source?: string; sourceRef?: string | null; estHours?: number | null; divisionHint?: Division | null; divisionWhy?: string };

export async function createTask(t: NewTask, userId: string): Promise<string> {
  const title = t.title.trim().slice(0, 300);
  if (!title) throw new ConflictError('BAD_INPUT', 'Add meg a feladat címét.');
  if (!dayOk(t.due)) throw new ConflictError('BAD_INPUT', 'Hibás határidő.');
  await checkOwner(t.ownerId ?? null, { kind: t.kind, title, source: t.source });
  if (t.projectId && !(await q1(`SELECT 1 FROM projects WHERE id = $1 AND deleted_at IS NULL`, [t.projectId]))) throw new ConflictError('BAD_INPUT', 'Nincs ilyen projekt.');
  const newId = await tx(async (c) => {
    const r = await c.query<{ id: string }>(`INSERT INTO todos (project_id, title, reason, kind, priority, owner_id, owner, due_at, source, source_ref, est_hours, created_by, division_hint, division_why)
      VALUES ($1,$2,$3,$4,$5,$6, coalesce((SELECT name FROM users WHERE id = $6), ''), $7::timestamptz, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [t.projectId ?? null, title, (t.reason ?? '').trim().slice(0, 2000), t.kind ?? 'feladat', t.priority ?? 'kozepes', t.ownerId ?? null, dueTs(t.due),
      t.source ?? 'kezi', t.sourceRef ?? null, t.estHours ?? null, userId, t.divisionHint ?? null, t.divisionWhy ?? '']);
    const id = r.rows[0].id;
    await c.query(`INSERT INTO todo_events (todo_id, user_id, kind, to_value) VALUES ($1, $2, 'letrehozva', $3)`, [id, userId, title]);
    await audit({ userId, action: 'task_created', entityType: 'todo', entityId: id, details: { ownerId: t.ownerId ?? null } }, c);
    return id;
  });
  if (t.ownerId !== userId) await tellTester(t.ownerId, newTasksHeading(1), [title]);
  return newId;
}

export type TaskPatch = { /** félretétel / visszavétel */ parked?: boolean; title?: string; reason?: string; status?: TaskStatus; blockedReason?: string | null; ownerId?: string | null; priority?: TaskPriority;
  due?: string | null; kind?: TaskKind; dependsOn?: string | null; estHours?: number | null; actualHours?: number | null; note?: string; version?: string };

/** Módosítás mezőnként naplózva. `version` = az utoljára látott updated_at: ha közben más módosította, ütközés (nem írjuk felül csendben).
 *  `quiet`: a hívó maga értesíti a Tesztelőt (több feladat egyszerre → egy értesítés). Visszaad: kihez és milyen feladat került most. */
export async function updateTask(id: string, p: TaskPatch, userId: string, quiet = false): Promise<{ given: string | null; title: string } | null> {
  if (!dayOk(p.due)) throw new ConflictError('BAD_INPUT', 'Hibás határidő.');
  if (p.ownerId) await checkOwner(p.ownerId, (await q1<{ kind: string; title: string; source: string }>(`SELECT kind, title, source FROM todos WHERE id = $1`, [id])) ?? undefined);
  const r = await tx(async (c) => {
    const t = (await c.query<{ id: string; title: string; reason: string; status: TaskStatus; owner_id: string | null; priority: string; due_at: Date | null; kind: string;
      depends_on: string | null; est_hours: string | null; actual_hours: string | null; deleted_at: Date | null; updated_at: Date; project_id: string | null; blocked_reason: string | null; source: string }>(
      `SELECT * FROM todos WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!t || t.deleted_at) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
    if (p.version && new Date(p.version).getTime() !== new Date(t.updated_at).getTime())
      throw new ConflictError('VERSION_CONFLICT', 'Közben valaki módosította ezt a feladatot. Frissítsd az oldalt, és nézd meg újra.');
    const ev: [string, string | null, string | null, string?][] = [];
    const set: string[] = [];
    const vals: unknown[] = [id];
    const put = (col: string, v: unknown, cast = '') => { vals.push(v); set.push(`${col} = $${vals.length}${cast}`); };

    if (p.title !== undefined && p.title.trim() && p.title.trim() !== t.title) { put('title', p.title.trim().slice(0, 300)); ev.push(['cim', t.title, p.title.trim().slice(0, 300)]); }
    if (p.reason !== undefined && p.reason.trim() !== t.reason) { put('reason', p.reason.trim().slice(0, 2000)); ev.push(['indok', null, null]); }
    if (p.kind !== undefined && p.kind !== t.kind) { put('kind', p.kind); ev.push(['tipus', t.kind, p.kind]); }
    if (p.priority !== undefined && p.priority !== t.priority) { put('priority', p.priority); ev.push(['prioritas', t.priority, p.priority]); }
    if (p.ownerId !== undefined && p.ownerId !== t.owner_id) {
      put('owner_id', p.ownerId);
      vals.push(p.ownerId); set.push(`owner = coalesce((SELECT name FROM users WHERE id = $${vals.length}), '')`);
      const names = await c.query<{ id: string; name: string }>(`SELECT id, name FROM users WHERE id = ANY($1)`, [[t.owner_id, p.ownerId].filter(Boolean)]);
      const nm = (x: string | null) => names.rows.find((r) => r.id === x)?.name ?? null;
      set.push('division = NULL', 'division_run = NULL');   // felelős váltásakor a divízió már nem dolgozik rajta
      ev.push(['felelos', nm(t.owner_id), nm(p.ownerId)]);
    }
    if (p.due !== undefined) {
      const old = t.due_at ? new Date(t.due_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' }) : null;
      if ((p.due ?? null) !== old) { put('due_at', dueTs(p.due), '::timestamptz'); ev.push(['hatarido', old, p.due ?? null]); }
    }
    if (p.dependsOn !== undefined && p.dependsOn !== t.depends_on) {
      if (p.dependsOn) {
        if (p.dependsOn === id) throw new ConflictError('BAD_INPUT', 'Egy feladat nem függhet saját magától.');
        // körkörös függés tiltva (lánc végigkövetése)
        let cur: string | null = p.dependsOn; let guard = 0;
        while (cur && guard++ < 50) {
          if (cur === id) throw new ConflictError('BAD_INPUT', 'Körkörös függés: ez a feladat már erre vár.');
          const nx: { depends_on: string | null; deleted_at: Date | null } | undefined = (await c.query<{ depends_on: string | null; deleted_at: Date | null }>(`SELECT depends_on, deleted_at FROM todos WHERE id = $1`, [cur])).rows[0];
          if (!nx) throw new ConflictError('BAD_INPUT', 'Nincs ilyen feladat, amire várni lehetne.');
          if (nx.deleted_at && cur === p.dependsOn) throw new ConflictError('BAD_INPUT', 'Törölt feladatra nem lehet várni.');
          cur = nx.depends_on;
        }
      }
      put('depends_on', p.dependsOn); ev.push(['fugges', t.depends_on, p.dependsOn]);
    }
    if (p.estHours !== undefined && Number(t.est_hours ?? NaN) !== (p.estHours ?? NaN)) { put('est_hours', p.estHours); ev.push(['becsles', t.est_hours, p.estHours === null ? null : String(p.estHours)]); }
    if (p.actualHours !== undefined && Number(t.actual_hours ?? NaN) !== (p.actualHours ?? NaN)) { put('actual_hours', p.actualHours); ev.push(['ora', t.actual_hours, p.actualHours === null ? null : String(p.actualHours)]); }
    if (p.status !== undefined && p.status !== t.status) {
      if (p.status === 'blokkolt' && !(p.blockedReason ?? '').trim()) throw new ConflictError('BAD_INPUT', 'Írd le röviden, min akadt el.');
      put('status', p.status);
      put('blocked_reason', p.status === 'blokkolt' ? p.blockedReason!.trim().slice(0, 500) : null);
      set.push(p.status === 'kesz' ? `done_at = coalesce(done_at, now())` : `done_at = NULL`);
      ev.push(['statusz', t.status, p.status, p.status === 'blokkolt' ? p.blockedReason!.trim().slice(0, 500) : undefined]);
    } else if (p.blockedReason !== undefined && t.status === 'blokkolt' && (p.blockedReason ?? '').trim() && p.blockedReason!.trim() !== t.blocked_reason) {
      put('blocked_reason', p.blockedReason!.trim().slice(0, 500)); ev.push(['elakadas', t.blocked_reason, p.blockedReason!.trim().slice(0, 500)]);
    }
    if (p.parked !== undefined) {
      if (p.parked && t.source !== 'level') throw new ConflictError('BAD_INPUT', 'Félretenni csak levélből jött feladatot lehet – másnak adj határidőt vagy zárd le.');
      set.push(p.parked ? 'parked_at = now(), unparked_at = NULL' : 'parked_at = NULL, unparked_at = now()');
      ev.push(['megjegyzes', null, null, p.parked ? PARK_NOTES.be : PARK_NOTES.vissza]);
    }
    const note = (p.note ?? '').trim().slice(0, 1000);
    if (note) ev.push(['megjegyzes', null, null, note]);
    if (!set.length && !note) return null;
    if (set.length) await c.query(`UPDATE todos SET ${set.join(', ')}, updated_at = now() WHERE id = $1`, vals);
    else await c.query(`UPDATE todos SET updated_at = now() WHERE id = $1`, [id]);
    for (const [kind, from, to, n] of ev)
      await c.query(`INSERT INTO todo_events (todo_id, user_id, kind, from_value, to_value, note) VALUES ($1,$2,$3,$4,$5,$6)`, [id, userId, kind, from, to, n ?? '']);
    if (p.status === 'kesz') await c.query(`UPDATE reminders SET status = 'lefutott' WHERE target_type = 'todo' AND target_id = $1 AND status = 'aktiv'`, [id]);
    await audit({ userId, action: 'task_updated', entityType: 'todo', entityId: id, details: { fields: ev.map((e) => e[0]) } }, c);
    const owner = p.ownerId !== undefined ? p.ownerId : t.owner_id, closed = (s: string) => s === 'kesz' || s === 'elutasitott';
    const open = !closed(p.status ?? t.status), given = open && !!owner && (owner !== t.owner_id || closed(t.status));
    return { title: ev.some((e) => e[0] === 'cim') ? p.title!.trim().slice(0, 300) : t.title, owner: open && owner !== userId ? owner : null, given, note: !!note };
  });
  if (!r) return null;
  if (!quiet && (r.given || r.note)) await tellTester(r.owner, r.given ? newTasksHeading(1) : 'Új megjegyzés egy feladatodnál', [r.title]);
  return { given: r.given ? r.owner : null, title: r.title };
}

export async function deleteTask(id: string, userId: string) {
  const r = await q1<{ id: string }>(`UPDATE todos SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id]);
  if (!r) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
  await q(`UPDATE reminders SET status = 'torolve' WHERE target_type = 'todo' AND target_id = $1 AND status = 'aktiv'`, [id]);
  await q(`INSERT INTO todo_events (todo_id, user_id, kind) VALUES ($1, $2, 'torolve')`, [id, userId]);
  await audit({ userId, action: 'task_deleted', entityType: 'todo', entityId: id });
}
