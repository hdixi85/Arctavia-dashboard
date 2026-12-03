import { addToCreators } from '@/lib/influencers/database';
import { badId, route } from '@/lib/http';

/** Felvétel a Creator-listába. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ ok: true, ...(await addToCreators(id, u.id)) });
});
