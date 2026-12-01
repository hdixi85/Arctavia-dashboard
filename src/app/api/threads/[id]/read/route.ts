import { markThreadRead } from '@/lib/inbox';
import { badId, route } from '@/lib/http';

/** Megnyitáskor: olvasott itt és a Gmailben is. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  await markThreadRead(id);
  return Response.json({ ok: true });
});
