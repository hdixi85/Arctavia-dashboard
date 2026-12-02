import { decksPending } from '@/lib/decks';
import { evaluateThread } from '@/lib/evaluation';
import { badId, route } from '@/lib/http';

/** Üzleti értékelés újrakészítése kérésre. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  try { await decksPending(3, id); } catch { /* a deck nélkül is értékelünk */ }
  const e = await evaluateThread(id, true);
  if (!e) return Response.json({ error: 'Az értékelés most nem készült el – próbáld újra később.' }, { status: 502 });
  return Response.json({ ok: true, score: e.score });
});
