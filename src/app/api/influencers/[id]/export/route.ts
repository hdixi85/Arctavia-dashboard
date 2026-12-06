import { resultsCsv, searchDetail } from '@/lib/influencers';
import { badId, route } from '@/lib/http';

/** A rangsorolt találatok CSV-ben (Excel), a kiválasztott csatornára és rendezésre szűrve. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const sp = new URL(req.url).searchParams;
  const d = await searchDetail(id, { channel: sp.get('ch') ?? undefined, sort: sp.get('sort') ?? undefined });
  if (!d) return Response.json({ error: 'Nincs ilyen keresés.' }, { status: 404 });
  return new Response(resultsCsv(d.rows), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="influencerek-${d.search.hardware}-${String(d.search.created_at).slice(0, 10)}.csv"`, 'cache-control': 'no-store' } });
});
