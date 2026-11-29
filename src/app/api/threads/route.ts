import { counts, listCards } from '@/lib/inbox';
import { route } from '@/lib/http';

const FILTERS = ['dontes', 'osszes', 'tajekoztato', 'kesobbre', 'lezart'] as const;
export const GET = route(async (req) => {
  const f = new URL(req.url).searchParams.get('filter') ?? 'dontes';
  const filter = (FILTERS as readonly string[]).includes(f) ? (f as (typeof FILTERS)[number]) : 'dontes';
  return Response.json({ cards: await listCards(filter), counts: await counts() });
});
