import { z } from 'zod';
import { convertToRunning, moveRank, restoreProject, setStatus, trashProject } from '@/lib/projects';
import { badId, body, route } from '@/lib/http';
import { clearDealFlag, undoTracking } from '@/lib/tracking';

const A = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), status: z.enum(['aktiv', 'lezart', 'archivalt', 'elvetett']) }),
  z.object({ type: z.literal('trash') }),
  z.object({ type: z.literal('restore') }),
  z.object({ type: z.literal('convert'), confirm: z.literal(true) }),
  z.object({ type: z.literal('deal_ok') }),
  z.object({ type: z.literal('undo'), eventId: z.coerce.number().int().positive() }),
  z.object({ type: z.literal('rank'), dir: z.enum(['fel', 'le']), order: z.array(z.string().uuid()).max(500).optional() }),
]);
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen projekt.' }, { status: 404 });
  const a = A.safeParse(await body(req));
  if (!a.success) return Response.json({ error: 'Érvénytelen művelet.' }, { status: 400 });
  const d = a.data;
  if (d.type === 'status') await setStatus(id, d.status, u.id);
  else if (d.type === 'trash') await trashProject(id, u.id);
  else if (d.type === 'restore') await restoreProject(id, u.id);
  else if (d.type === 'convert') await convertToRunning(id, u.id);
  else if (d.type === 'deal_ok') await clearDealFlag(id, u.id);
  else if (d.type === 'undo') {
    const r = await undoTracking(id, d.eventId, u.id);
    if (!r.reverted.length) return Response.json({ error: 'Nincs mit visszavonni (azóta módosult).' }, { status: 409 });
  }
  else await moveRank(id, d.dir, u.id, d.order);
  return Response.json({ ok: true });
});
