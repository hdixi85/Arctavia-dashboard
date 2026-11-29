import { z } from 'zod';
import { batchApprove } from '@/lib/send';
import { body, route } from '@/lib/http';

const B = z.object({
  batchKey: z.string().min(8).max(80),
  items: z.array(z.object({ draftId: z.string().uuid(), version: z.number().int().positive(), expectedLastMessageId: z.string().uuid() })).min(1).max(50),
});
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kijelölés.' }, { status: 400 });
  return Response.json(await batchApprove({ userId: u.id, batchKey: b.data.batchKey, items: b.data.items }));
});
