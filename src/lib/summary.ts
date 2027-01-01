import { q, q1 } from './db';
import { counts } from './inbox';
import { splitDecisions } from './overview';
import { dueToday } from './projects';
import { pushToUsers } from './push';
import { assignees } from './tasks';
import { budapestDay } from './time';
import { budapestParts } from './tz';

/** Munkanapokon, a megadott budapesti időpont után EGYSZER (a nap az elsődleges kulcs): rövid összefoglaló értesítés. Nem küld e-mailt, nem használ AI-t. */
export async function dailySummary(now = new Date(), at = process.env.DAILY_SUMMARY_TIME ?? '08:30'): Promise<{ sent: boolean; body?: string }> {
  const p = budapestParts(now);
  if (p.wd === 0 || p.wd === 6) return { sent: false };
  const [h, m] = at.split(':').map(Number);
  if (p.h * 60 + p.mi < h * 60 + m) return { sent: false };
  const day = budapestDay(now);
  if (await q1('SELECT 1 FROM daily_summaries WHERE day = $1', [day])) return { sent: false };

  const c = await counts();
  const human = [...(await splitDecisions()).human.keys()];   // ugyanaz, mint a Ma oldal „Rád vár” csempéje – egy szám mindenhol (2026-12-25)
  const due = await dueToday();
  const x = await q1<{ surgos: number; followups: number; suggestions: number }>(`SELECT
      (SELECT count(*)::int FROM mail_threads WHERE id = ANY($1::uuid[]) AND priority = 'surgos') AS surgos,
      (SELECT count(*)::int FROM drafts WHERE status = 'aktiv' AND source = 'utankovetes') AS followups,
      (SELECT count(*)::int FROM project_suggestions s JOIN projects p ON p.id = s.project_id WHERE s.status = 'nyitott' AND p.deleted_at IS NULL) AS suggestions`, [human]);
  const today = due.decisions.filter((d) => d.due === day).length;
  const urgent = async (ids: string[]) => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads WHERE id = ANY($1::uuid[]) AND priority = 'surgos'`, [ids]))?.n ?? 0;
  const bodyFor = (n: number, surgos: number) => [
    `${n} levél vár rád${surgos ? ` (${surgos} magas prioritású)` : ''}`,
    x?.followups ? `${x.followups} utánkövetés` : '',
    today ? `${today} ma esedékes döntés` : '',
    due.overdueDecisions ? `${due.overdueDecisions} lejárt döntés` : '',
    due.overdueTodos ? `${due.overdueTodos} lejárt teendő` : '',
    x?.suggestions ? `${x.suggestions} projektjavaslat` : '',
    c.ellenorzes ? `${c.ellenorzes} ellenőrizendő küldés` : '',
  ].filter(Boolean).join(' · ');
  const body = bodyFor(human.length, x?.surgos ?? 0);
  const data = { counts: c, surgos: x?.surgos ?? 0, followups: x?.followups ?? 0, today, overdueDecisions: due.overdueDecisions, overdueTodos: due.overdueTodos, suggestions: x?.suggestions ?? 0 };
  const ins = await q(`INSERT INTO daily_summaries (day, data) VALUES ($1, $2) ON CONFLICT (day) DO NOTHING RETURNING day`, [day, JSON.stringify(data)]);
  if (!ins.length) return { sent: false };      // párhuzamos futás: más már elküldte
  // a Ma oldalt nyitja: reggel ezzel indul az app, és a benne lévő számok is ott vannak (Dani 2027-01-01: „nem a mával kezdődik, hanem a levelekkel”)
  // személyre szólóan (Dani 2026-12-28): mindenkinek a saját „Rád vár” száma megy
  for (const p of await assignees()) {
    const { mine } = await splitDecisions(p);
    const own = mine.size === human.length ? body : bodyFor(mine.size, await urgent([...mine.keys()]));
    await q(`INSERT INTO notifications (user_id, title, body, url) VALUES ($1, $2, $3, '/ma')`, [p.id, 'Napi összefoglaló', own]);
    await pushToUsers([p.id], { title: 'Napi összefoglaló', body: own, url: '/ma' });
  }
  return { sent: true, body };
}
