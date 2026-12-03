import { searchDetail } from '@/lib/influencers';
import { badId, route } from '@/lib/http';

/** Állapot (a futás közbeni frissítéshez). */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const d = await searchDetail(id);
  if (!d) return Response.json({ error: 'Nincs ilyen keresés.' }, { status: 404 });
  return Response.json({ status: d.search.status, progress: d.search.progress, results: d.rows.length });
});
