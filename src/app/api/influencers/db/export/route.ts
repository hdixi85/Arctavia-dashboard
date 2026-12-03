import { listDatabase } from '@/lib/influencers/database';
import { resultsCsv } from '@/lib/influencers';
import { route } from '@/lib/http';

/** Az influencer-adatbázis CSV-ben (Excel), a kiválasztott szűrőkkel. */
export const GET = route(async (req) => {
  const sp = new URL(req.url).searchParams;
  const d = await listDatabase({ channel: sp.get('ch') ?? undefined, hardware: sp.get('hw') ?? undefined, sort: sp.get('sort') ?? undefined, q: sp.get('q') ?? undefined });
  return new Response(resultsCsv(d.rows), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="influencer-adatbazis-${new Date().toISOString().slice(0, 10)}.csv"`, 'cache-control': 'no-store' } });
});
