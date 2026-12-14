import { cancelCoach } from '@/lib/coach';
import { badId, route } from '@/lib/http';

// Saját, még feldolgozatlan „Mit változtassak?” kérés visszavonása.
export const DELETE = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen kérés.' }, { status: 404 });
  await cancelCoach(id, u);
  return Response.json({ ok: true });
});
