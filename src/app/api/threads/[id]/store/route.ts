import { z } from 'zod';
import { checkThread, storeFeedback } from '@/lib/storecheck';
import { badId, body, route } from '@/lib/http';

const B = z.discriminatedUnion('action', [z.object({ action: z.literal('check') }), z.object({ action: z.literal('feedback'), interested: z.boolean() })]);
/** Store-link ellenőrzése most / visszajelzés („Érdekel minket” / „Nem nekünk való”) – ebből tanul az ajánló. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.action === 'check') {
    const c = await checkThread(id);
    if (!c) return Response.json({ error: 'Nem találtam store-linket a levelekben.' }, { status: 404 });
    return Response.json({ ok: true, check: c });
  }
  await storeFeedback(id, b.data.interested, u.id);
  return Response.json({ ok: true });
});
