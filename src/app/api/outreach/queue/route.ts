import { z } from 'zod';
import { queueOutreach } from '@/lib/outreach';
import { body, route, UUID } from '@/lib/http';

/**
 * Küldés indítása (csak e-mail): a megtekintett verziók jóváhagyása és sorba állítása – kifejezett megerősítéssel.
 * A worker egyesével küldi (napi limit, 2–4 perc szünet), minden creatornak külön levélben.
 */
const B = z.object({ items: z.array(z.object({ id: z.string().regex(UUID), version: z.number().int() })).min(1).max(200), confirm: z.literal(true) });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'A küldéshez megerősítés kell.' }, { status: 400 });
  return Response.json({ ok: true, ...(await queueOutreach(b.data.items, u.id)) });
});
