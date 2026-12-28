import { q, q1 } from './db';
import { ConflictError } from './errors';
import { maskKeys } from './keys';
import { PARK_NOTES, PARK_WHY, updateTask } from './tasks';

/**
 * A Tesztelő sima feladatai (Dani 2026-12-28: „Igen” – a saját Tesztelés oldalán, a levelek tartalma nélkül).
 * Amit lát: cím, határidő, prioritás, a kézzel írt feladat részletei, és ami azóta került a naplóba megjegyzésként, hogy az övé.
 * Amit nem: levél, indoklás (ha nem kézzel írt feladat), a divízió eredménye és elakadási oka, projekt, más feladata, korábbi megjegyzések.
 */
export type TesterNote = { text: string; at: string; mine: boolean };
export type TesterTask = { id: string; title: string; details: string; priority: string; due_at: string | null; overdue: boolean; waiting: boolean; done: boolean;
  /** csak ha ő maga jelezte */ stuck: string | null; notes: TesterNote[]; updated_at: string };
export const TESTER_DONE_DAYS = 7;

/** A feladat utoljára ekkor került hozzá: ami ennél régebbi a naplóban, az nem neki szólt. */
const SINCE = `coalesce((SELECT max(f.id) FROM todo_events f WHERE f.todo_id = t.id AND f.kind IN ('felelos', 'divizio')), 0)`;
/** Kézzel félretett feladat a Tesztelőnél sem teendő, amíg vissza nem jön – kivéve, ha a félretétel után adták neki. */
const PARKED = `(${PARK_WHY} IS NOT DISTINCT FROM 'kezi' AND NOT EXISTS (SELECT 1 FROM todo_events f WHERE f.todo_id = t.id AND f.kind = 'felelos' AND f.at > t.parked_at))`;
const LIVE = `t.deleted_at IS NULL AND (p.id IS NULL OR p.deleted_at IS NULL)`;

export async function testerTasks(userId: string): Promise<TesterTask[]> {
  const rows = await q<TesterTask>(`SELECT t.id, t.title, CASE WHEN t.source = 'kezi' THEN t.reason ELSE '' END AS details, t.priority, t.due_at, t.updated_at,
      t.status = 'kesz' AS done, (t.status <> 'kesz' AND coalesce(t.due_at < now(), false)) AS overdue,
      EXISTS (SELECT 1 FROM todos d WHERE d.id = t.depends_on AND d.deleted_at IS NULL AND d.status NOT IN ('kesz', 'elutasitott')) AS waiting,
      CASE WHEN t.status = 'blokkolt' AND (SELECT e.user_id FROM todo_events e WHERE e.todo_id = t.id AND e.id > ${SINCE}
        AND (e.kind = 'elakadas' OR (e.kind = 'statusz' AND e.to_value = 'blokkolt')) ORDER BY e.id DESC LIMIT 1) = $1 THEN t.blocked_reason END AS stuck,
      coalesce((SELECT json_agg(json_build_object('text', e.note, 'at', e.at, 'mine', e.user_id = $1) ORDER BY e.id) FROM todo_events e
        WHERE e.todo_id = t.id AND e.kind = 'megjegyzes' AND e.user_id IS NOT NULL AND e.note <> ALL($3) AND e.id > ${SINCE}), '[]'::json) AS notes
    FROM todos t LEFT JOIN projects p ON p.id = t.project_id
    WHERE ${LIVE} AND t.owner_id = $1 AND NOT ${PARKED} AND t.status <> 'elutasitott' AND (t.status <> 'kesz' OR t.done_at > now() - make_interval(days => $2))
    ORDER BY t.status = 'kesz', (t.priority = 'magas') DESC, t.due_at NULLS LAST, t.created_at`, [userId, TESTER_DONE_DAYS, Object.values(PARK_NOTES)]);
  return rows.map((t) => ({ ...t, title: maskKeys(t.title) }));
}

export type TesterAct = { action: 'kesz' | 'elakadt' | 'megjegyzes'; note: string; version: string };
/** A Tesztelő csak a saját nyitott feladatát jelölheti: kész, elakadt (okkal), megjegyzés. A kiosztó értesítést kap. */
export async function testerAct(id: string, a: TesterAct, user: { id: string; name: string }) {
  const note = a.note.trim();
  const t = await q1<{ title: string }>(`SELECT t.title FROM todos t LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.id = $1 AND t.owner_id = $2 AND ${LIVE} AND t.status NOT IN ('kesz', 'elutasitott')`, [id, user.id]);
  if (!t) throw new ConflictError('NOT_FOUND', 'Ez a feladat már nincs nálad, vagy lezárták. Frissítsd az oldalt.');
  if (a.action === 'elakadt' && !note) throw new ConflictError('BAD_INPUT', 'Írd le röviden, min akadtál el.');
  if (a.action === 'megjegyzes' && !note) throw new ConflictError('BAD_INPUT', 'Írd be a megjegyzést.');
  await updateTask(id, a.action === 'elakadt' ? { status: 'blokkolt', blockedReason: note, version: a.version }
    : { ...(a.action === 'kesz' ? { status: 'kesz' as const } : {}), note, version: a.version }, user.id);
  // aki kiosztotta (ha még aktív Admin / Csapattag), különben az adminok
  const by = await q1<{ id: string }>(`SELECT u.id FROM todo_events e JOIN users u ON u.id = e.user_id
    WHERE e.todo_id = $1 AND e.kind IN ('letrehozva', 'felelos') AND u.active AND u.role IN ('admin', 'csapattag') ORDER BY e.id DESC LIMIT 1`, [id]);
  const to = by ? [by.id] : (await q<{ id: string }>(`SELECT id FROM users WHERE active AND role = 'admin'`)).map((x) => x.id);
  const head = { kesz: 'kész a feladattal', elakadt: 'elakadt egy feladattal', megjegyzes: 'írt egy feladathoz' }[a.action];
  const { notifyUsers } = await import('./qa');
  await notifyUsers(to, `${user.name} ${head}`, `${t.title}${note ? ` – ${note.slice(0, 200)}` : ''}`, a.action === 'kesz' ? '/feladatok?n=kesz' : '/feladatok?n=ember')
    .catch((e: Error) => console.error('Értesítés nem sikerült:', e.message));
}
