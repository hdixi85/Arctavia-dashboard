import { creatorsCsv, listCreators } from '@/lib/creators';
import { parseCreatorFilter, type CreatorSP } from '@/lib/creators/filter';
import { route } from '@/lib/http';

/** A szűrt, rangsorolt Creator-lista CSV-ben (Excel). */
export const GET = route(async (req) => {
  const sp = Object.fromEntries(new URL(req.url).searchParams) as CreatorSP;
  const r = await listCreators(parseCreatorFilter(sp));
  const day = new Date().toISOString().slice(0, 10);
  return new Response(creatorsCsv(r.items), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="creatorok-${day}.csv"`, 'cache-control': 'no-store' } });
});
