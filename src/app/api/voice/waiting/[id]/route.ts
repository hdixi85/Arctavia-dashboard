import { badId, route } from '@/lib/http';
import { cancelWaiting, waitingSends } from '@/lib/voice/actions';

/** Szóban jóváhagyott, még ki nem ment levél visszavonása (a 10 perces várakozás alatt) – csak a saját, csak admin. */
export const DELETE = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen levél.' }, { status: 404 });
  if (u.role !== 'admin') return Response.json({ error: 'Csak admin.' }, { status: 403 });
  const n = await cancelWaiting(u.id, id);
  if (!n) return Response.json({ error: 'Ez már nem vonható vissza (kiment, vagy már visszavonták).' }, { status: 409 });
  return Response.json({ ok: true, waiting: await waitingSends(u.id) });
});
