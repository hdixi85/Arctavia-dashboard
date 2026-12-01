import { z } from 'zod';
import { dismissTopic } from '@/lib/topics';
import { body, route } from '@/lib/http';
const B = z.object({ key: z.string().min(3).max(220) });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await dismissTopic(b.data.key, u.id);
  return Response.json({ ok: true });
});
