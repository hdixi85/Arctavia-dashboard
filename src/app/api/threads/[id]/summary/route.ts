import { summarizeThread } from '@/lib/thread-summary';
import { badId, route } from '@/lib/http';

/** Összefoglaló frissítése kérésre (rövid szálnál is). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  const s = await summarizeThread(id, true);
  if (!s) return Response.json({ error: 'Az összefoglaló most nem készült el – próbáld újra később.' }, { status: 502 });
  return Response.json({ ok: true, summary: s });
});
