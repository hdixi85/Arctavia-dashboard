import { z } from 'zod';
import { tidyDesk, untidy } from '@/lib/desk-tidy';
import { body, route } from '@/lib/http';
import { isAdmin } from '@/lib/permissions';

const B = z.discriminatedUnion('action', [z.object({ action: z.literal('tidy'), ids: z.array(z.string().uuid()).min(1).max(300) }), z.object({ action: z.literal('back'), id: z.string().uuid() })]);
/** Az Asztal rendezése (csak Admin): az app által odatett, el nem döntött játékok vissza a Játékok közé, és a visszatétel. Levelet nem küld, nem töröl. */
export const POST = route(async (req, u) => {
  if (!isAdmin(u)) return Response.json({ error: 'Az Asztalt csak Admin rendezheti.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.action === 'back') { await untidy(b.data.id, u); return Response.json({ ok: true }); }
  return Response.json({ ok: true, ...(await tidyDesk(b.data.ids, u)) });
});
