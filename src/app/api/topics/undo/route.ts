import { z } from 'zod';
import { undoTopic } from '@/lib/topics';
import { body, route } from '@/lib/http';
const B = z.object({ key: z.string().min(3).max(220), projectId: z.string().uuid().nullable() });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await undoTopic(b.data.key, b.data.projectId, u.id);
  return Response.json({ ok: true });
});
