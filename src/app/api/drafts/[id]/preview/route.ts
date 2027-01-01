import { preview } from '@/lib/send';
import { badId, route } from '@/lib/http';

export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen tervezet.' }, { status: 404 });
  const p = await preview(id, { quick: true });
  return p ? Response.json(p) : Response.json({ error: 'Nincs ilyen tervezet.' }, { status: 404 });
});
