import { audit } from './audit';
import { q, q1, tx } from './db';
import { ConflictError } from './errors';
import { addEvent } from './projects';
import { pushToAll } from './push';
import { nextOccurrence, type Recurrence } from './tz';

export type ReminderRow = { id: string; target_type: 'project' | 'todo'; target_id: string; title: string; next_at: string; recurrence: Recurrence; status: string; last_fired_at: string | null; fire_count: number };
const RECS: Recurrence[] = ['egyszeri', 'naponta', 'munkanaponta', 'hetente', 'havonta'];

async function targetInfo(type: 'project' | 'todo', id: string) {
  if (type === 'project') {
    const p = await q1<{ id: string; name: string; deleted_at: string | null; kind: string }>('SELECT id, name, deleted_at, kind FROM projects WHERE id = $1', [id]);
    return p && !p.deleted_at ? { projectId: p.id, label: p.name, url: `/${p.kind === 'futo' ? 'projektek' : 'asztalon'}/${p.id}` } : null;
  }
  const t = await q1<{ id: string; title: string; project_id: string | null; deleted_at: string | null; kind: string | null }>(
    `SELECT t.id, t.title, t.project_id, t.deleted_at, p.kind FROM todos t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = $1`, [id]);
  return t && !t.deleted_at ? { projectId: t.project_id, label: t.title, url: t.project_id ? `/${t.kind === 'futo' ? 'projektek' : 'asztalon'}/${t.project_id}` : '/levelek' } : null;
}

export async function createReminder(r: { targetType: 'project' | 'todo'; targetId: string; title: string; nextAt: string; recurrence: Recurrence }, userId: string) {
  if (!RECS.includes(r.recurrence)) throw new ConflictError('BAD_INPUT', 'Ismeretlen ismétlődés.');
  if (isNaN(Date.parse(r.nextAt))) throw new ConflictError('BAD_INPUT', 'Érvénytelen időpont.');
  const t = await targetInfo(r.targetType, r.targetId);
  if (!t) throw new ConflictError('NOT_FOUND', 'Az emlékeztető célja nem található.');
  const row = await q<{ id: string }>(`INSERT INTO reminders (target_type, target_id, title, next_at, recurrence, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [r.targetType, r.targetId, r.title.trim() || t.label, r.nextAt, r.recurrence, userId]);
  if (t.projectId) await addEvent(null, { projectId: t.projectId, userId, kind: 'emlekezteto', text: `Emlékeztető beállítva: ${r.title.trim() || t.label}`, substantive: false });
  return row[0].id;
}

export async function updateReminder(id: string, patch: { title?: string; nextAt?: string; recurrence?: Recurrence; delete?: boolean }, userId: string) {
  const cur = await q1<ReminderRow>('SELECT * FROM reminders WHERE id = $1', [id]);
  if (!cur || cur.status === 'torolve') throw new ConflictError('NOT_FOUND', 'Nincs ilyen emlékeztető.');
  if (patch.delete) { await q(`UPDATE reminders SET status = 'torolve', updated_at = now() WHERE id = $1`, [id]); }
  else {
    if (patch.recurrence && !RECS.includes(patch.recurrence)) throw new ConflictError('BAD_INPUT', 'Ismeretlen ismétlődés.');
    if (patch.nextAt && isNaN(Date.parse(patch.nextAt))) throw new ConflictError('BAD_INPUT', 'Érvénytelen időpont.');
    // elhalasztás / módosítás: egy lefutott egyszeri emlékeztető új időponttal újra aktív lesz
    await q(`UPDATE reminders SET title = coalesce($2, title), next_at = coalesce($3, next_at), recurrence = coalesce($4, recurrence),
             status = CASE WHEN $3::timestamptz IS NOT NULL THEN 'aktiv' ELSE status END, updated_at = now() WHERE id = $1`,
      [id, patch.title?.trim() || null, patch.nextAt ?? null, patch.recurrence ?? null]);
  }
  await audit({ userId, action: patch.delete ? 'reminder_deleted' : 'reminder_updated', entityType: 'reminder', entityId: id, details: patch as Record<string, unknown> });
}

/**
 * Esedékes emlékeztetők kézbesítése (a worker percenként hívja; az app bezárása nem számít).
 * SKIP LOCKED: több worker esetén sem kézbesít kétszer.
 */
export async function fireDueReminders(now = new Date()): Promise<{ fired: number; pushed: number }> {
  let fired = 0, pushed = 0;
  const due = await tx(async (c) => {
    const rows = (await c.query<ReminderRow>(`SELECT * FROM reminders WHERE status = 'aktiv' AND next_at <= $1 ORDER BY next_at LIMIT 50 FOR UPDATE SKIP LOCKED`, [now])).rows;
    const out: { r: ReminderRow; url: string; label: string }[] = [];
    for (const r of rows) {
      const t = await targetInfo(r.target_type, r.target_id);
      if (!t) { await c.query(`UPDATE reminders SET status = 'torolve' WHERE id = $1`, [r.id]); continue; }
      const next = nextOccurrence(new Date(r.next_at), r.recurrence, now);
      await c.query(`UPDATE reminders SET last_fired_at = $2, fire_count = fire_count + 1, next_at = coalesce($3, next_at),
                     status = CASE WHEN $3::timestamptz IS NULL THEN 'lefutott' ELSE 'aktiv' END, updated_at = now() WHERE id = $1`, [r.id, now, next]);
      await c.query(`INSERT INTO notifications (user_id, reminder_id, title, body, url) SELECT id, $1, $2, $3, $4 FROM users WHERE active AND role IN ('admin', 'csapattag')`,
        [r.id, r.title, t.label !== r.title ? t.label : 'Emlékeztető', t.url]);
      out.push({ r, url: t.url, label: t.label });
    }
    return out;
  });
  for (const d of due) {
    fired++;
    const p = await pushToAll({ title: d.r.title, body: d.label, url: d.url });
    pushed += p.sent;
  }
  return { fired, pushed };
}

export async function notificationsFor(userId: string, limit = 30) {
  return q<{ id: string; title: string; body: string; url: string; created_at: string; read_at: string | null }>(
    `SELECT id, title, body, url, created_at, read_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`, [userId, limit]);
}
export async function unreadCount(userId: string) {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [userId]))?.n ?? 0;
}
export async function markRead(userId: string, id?: string) {
  if (id) await q(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id = $2`, [userId, id]);
  else await q(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [userId]);
}

/** Esedékes (24 órán belüli) és lejárt emlékeztetők a megjelenítéshez. */
export async function upcomingReminders() {
  return q<ReminderRow & { label: string | null }>(`
    SELECT r.*, coalesce(p.name, t.title) AS label FROM reminders r
    LEFT JOIN projects p ON r.target_type = 'project' AND p.id = r.target_id
    LEFT JOIN todos t ON r.target_type = 'todo' AND t.id = r.target_id
    WHERE r.status = 'aktiv' AND r.next_at <= now() + interval '24 hours' ORDER BY r.next_at LIMIT 20`);
}

