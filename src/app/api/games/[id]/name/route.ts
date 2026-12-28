import { z } from 'zod';
import { renameGame } from '@/lib/game-names';
import { badId, body, route } from '@/lib/http';
import { isQaManager } from '@/lib/permissions';

const B = z.object({ name: z.string().trim().min(2).max(80) });
/** Játék átnevezése kézzel (Admin / Csapattag) – ezt a Claude többé nem írja felül. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (!isQaManager(u)) return Response.json({ error: 'Átnevezni Admin vagy Csapattag tud.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'A név 2–80 karakter lehet.' }, { status: 400 });
  return Response.json({ ok: true, ...(await renameGame(id, b.data.name, { by: 'kezi', userId: u.id })) });
});
