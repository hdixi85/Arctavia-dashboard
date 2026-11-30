import { addDecision } from '@/lib/projects';
import { DecisionSchema } from '@/lib/schemas';
import { badId, body, route } from '@/lib/http';
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = DecisionSchema.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen döntés.' }, { status: 400 });
  await addDecision(id, b.data, u.id);
  return Response.json({ ok: true });
});
