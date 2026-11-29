import { reconcileJob } from '@/lib/send';
import { badId, route } from '@/lib/http';
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen küldés.' }, { status: 404 });
  return Response.json(await reconcileJob(id, u.id));
});
