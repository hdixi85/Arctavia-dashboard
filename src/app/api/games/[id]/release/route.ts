import { badId, route } from '@/lib/http';
import { recountNow } from '@/lib/release-tracking';

/**
 * Megjelenés utáni mérés: „Visszaszámolás most” – a saját Steam-játék értékelésszáma a +7 / +30 / +90 / +365. napon a Steam értékelés-listájából.
 * Csak admin (a saját játékok adata bizalmas). Levelet nem küld, a boltba nem ír.
 */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  if (u.role !== 'admin') return Response.json({ error: 'Csak admin.' }, { status: 403 });
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json(await recountNow(id, u.id));
});
