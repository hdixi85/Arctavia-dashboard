import { discardOutreach } from '@/lib/marketing';
import { badId, route } from '@/lib/http';

export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await discardOutreach(id, u.id);
  return Response.json({ ok: true });
});
