import { z } from 'zod';
import { batchPrepare } from '@/lib/send';
import { body, route } from '@/lib/http';

const B = z.object({ draftIds: z.array(z.string().uuid()).min(1).max(50) });
export const POST = route(async (req) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Nincs kijelölhető tervezet.' }, { status: 400 });
  return Response.json({ items: await batchPrepare(b.data.draftIds) });
});
