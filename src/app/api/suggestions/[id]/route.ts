import { z } from 'zod';
import { decideSuggestion } from '@/lib/projects';
import { badId, body, route } from '@/lib/http';
const B = z.object({ accept: z.boolean() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await decideSuggestion(id, b.data.accept, u.id);
  return Response.json({ ok: true });
});
