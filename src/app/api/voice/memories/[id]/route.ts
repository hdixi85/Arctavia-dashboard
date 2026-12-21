import { badId, route } from '@/lib/http';
import { forget } from '@/lib/voice/actions';

/** A hangasszisztens egy emlékének törlése – csak a sajátját törölheti bárki. */
export const DELETE = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id) || !(await forget(u.id, id))) return Response.json({ error: 'Nincs ilyen emlék.' }, { status: 404 });
  return Response.json({ ok: true });
});
