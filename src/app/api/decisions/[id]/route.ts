import { z } from 'zod';
import { closeDecision } from '@/lib/projects';
import { badId, body, route } from '@/lib/http';
const B = z.object({ status: z.enum(['eldontve', 'elvetve']), outcome: z.string().max(1000).default('') });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await closeDecision(id, b.data.status, b.data.outcome, u.id);
  return Response.json({ ok: true });
});
