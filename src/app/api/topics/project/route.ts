import { z } from 'zod';
import { projectFromTopic } from '@/lib/topics';
import { body, route } from '@/lib/http';
const B = z.object({ key: z.string().min(3).max(220), kind: z.enum(['futo', 'asztalon']) });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ id: await projectFromTopic(b.data.key, b.data.kind, u.id) });
});
