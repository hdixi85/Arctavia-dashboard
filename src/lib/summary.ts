import { q, q1 } from './db';
import { humanDecisions } from './decisions';
import { counts } from './inbox';
import { dueToday } from './projects';
import { pushToAll } from './push';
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
  const human = [...(await humanDecisions()).keys()];   // ugyanaz, mint a Ma oldal „Rád vár” csempéje – egy szám mindenhol (2026-12-25)
  const due = await dueToday();
  const x = await q1<{ surgos: number; followups: number; suggestions: number }>(`SELECT
      (SELECT count(*)::int FROM mail_threads WHERE id = ANY($1::uuid[]) AND priority = 'surgos') AS surgos,
      (SELECT count(*)::int FROM drafts WHERE status = 'aktiv' AND source = 'utankovetes') AS followups,
      (SELECT count(*)::int FROM project_suggestions s JOIN projects p ON p.id = s.project_id WHERE s.status = 'nyitott' AND p.deleted_at IS NULL) AS suggestions`, [human]);
  const today = due.decisions.filter((d) => d.due === day).length;
  const parts = [
    `${human.length} levél vár rád${x?.surgos ? ` (${x.surgos} magas prioritású)` : ''}`,
    x?.followups ? `${x.followups} utánkövetés` : '',
    today ? `${today} ma esedékes döntés` : '',
    due.overdueDecisions ? `${due.overdueDecisions} lejárt döntés` : '',
    due.overdueTodos ? `${due.overdueTodos} lejárt teendő` : '',
    x?.suggestions ? `${x.suggestions} projektjavaslat` : '',
    c.ellenorzes ? `${c.ellenorzes} ellenőrizendő küldés` : '',
  ].filter(Boolean);
  const body = parts.join(' · ');
  const data = { counts: c, surgos: x?.surgos ?? 0, followups: x?.followups ?? 0, today, overdueDecisions: due.overdueDecisions, overdueTodos: due.overdueTodos, suggestions: x?.suggestions ?? 0 };
  const ins = await q(`INSERT INTO daily_summaries (day, data) VALUES ($1, $2) ON CONFLICT (day) DO NOTHING RETURNING day`, [day, JSON.stringify(data)]);
  if (!ins.length) return { sent: false };      // párhuzamos futás: más már elküldte
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/levelek' FROM users WHERE active AND role IN ('admin', 'csapattag')`, ['Napi összefoglaló', body]);
  await pushToAll({ title: 'Napi összefoglaló', body, url: '/levelek' });
  return { sent: true, body };
}
