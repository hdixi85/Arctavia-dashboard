import { badId, route } from '@/lib/http';
import { deleteSaved } from '@/lib/saved-filters';

// csak a saját mentett szűrő törölhető
export const DELETE = route<{ params: Promise<{ id: string }> }>(async (_req, u, ctx) => {
  const { id } = await ctx.params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen azonosító.' }, { status: 400 });
  return (await deleteSaved(u.id, id)) ? Response.json({ ok: true }) : Response.json({ error: 'Nincs ilyen mentett szűrőd.' }, { status: 404 });
});
