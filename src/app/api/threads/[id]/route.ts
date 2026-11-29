import { getThread } from '@/lib/inbox';
import { badId, route } from '@/lib/http';

export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  const t = await getThread(id);
  return t ? Response.json(t) : Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
});
