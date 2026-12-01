import { z } from 'zod';
import { decideSpam } from '@/lib/spam';
import { badId, body, route } from '@/lib/http';

const B = z.object({ rescue: z.boolean() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await decideSpam(id, b.data.rescue, u.id);
  return Response.json({ ok: true });
});
