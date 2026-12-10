import { q1 } from '@/lib/db';
import { route } from '@/lib/http';

/** Könnyű „változott-e valami” ellenőrzés az élő frissítéshez (levelek, olvasottság, tervezetek). */
export const GET = route(async (_req, u) => {
  // Tesztelő: a levelezésről semmit nem árulunk el, csak a saját feladatai változását jelezzük
  if (u.role === 'tesztelo') {
    const t = await q1<{ v: string }>(`SELECT coalesce(max(updated_at)::text, '') AS v FROM qa_assignments WHERE tester_id = $1`, [u.id]);
    return Response.json({ v: t?.v ?? '' }, { headers: { 'cache-control': 'no-store' } });
  }
  const r = await q1<{ v: string }>(`SELECT concat_ws('|', (SELECT max(created_at) FROM mail_messages), (SELECT max(updated_at) FROM mail_threads),
    (SELECT count(*) FROM mail_threads WHERE unread AND hidden_at IS NULL), (SELECT max(updated_at) FROM drafts)) AS v`);
  return Response.json({ v: r?.v ?? '' }, { headers: { 'cache-control': 'no-store' } });
});
