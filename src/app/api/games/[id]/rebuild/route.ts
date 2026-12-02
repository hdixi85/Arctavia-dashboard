import { rebuildGame } from '@/lib/games';
import { q } from '@/lib/db';
import { badId, route } from '@/lib/http';

/** Adatlap frissítése most (idővonal, állapot, pontszám). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen játék.' }, { status: 404 });
  await q(`UPDATE games SET rebuilt_key = NULL WHERE id = $1`, [id]);
  await rebuildGame(id);
  return Response.json({ ok: true });
});
