import { z } from 'zod';
import { STATUSES, updateEntry } from '@/lib/marketing-budget';
import { badId, body, route } from '@/lib/http';

/** Tétel: állapotváltás, visszavonás (Admin, Csapattag); túlkeret jóváhagyása / elutasítása (csak admin – a lib ellenőrzi). */
const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), status: z.enum(STATUSES) }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('approve'), reason: z.string().max(500) }),
  z.object({ action: z.literal('reject'), reason: z.string().max(500) }),
]);
export const POST = route<{ params: Promise<{ id: string; entryId: string }> }>(async (req, u, { params }) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Ehhez Admin vagy Csapattag kell.' }, { status: 403 });
  const { id, entryId } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || badId(entryId) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json(await updateEntry(id, entryId, b.data, u));
});
