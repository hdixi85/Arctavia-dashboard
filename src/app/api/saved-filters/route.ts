import { z } from 'zod';
import { body, route } from '@/lib/http';
import { canUse, listSaved, saveFilter } from '@/lib/saved-filters';

// Mentett szűrők – személyes (bármely bejelentkezett felhasználó, de csak olyan oldalra, amelyhez hozzáfér; a lib ellenőrzi)
const PAGE = z.enum(['levelek', 'jatekok']);
const B = z.object({ page: PAGE, name: z.string().max(80), query: z.string().max(1000) });
export const GET = route(async (req, u) => {
  const p = PAGE.safeParse(new URL(req.url).searchParams.get('page'));
  if (!p.success) return Response.json({ error: 'Érvénytelen oldal.' }, { status: 400 });
  if (!canUse(u, p.data)) return Response.json({ error: 'Ehhez a részhez nincs hozzáférésed.' }, { status: 403 });
  return Response.json({ items: await listSaved(u.id, p.data) });
});
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const r = await saveFilter(u, b.data.page, b.data.name, b.data.query);
  if (!r.ok) return Response.json({ error: r.error }, { status: canUse(u, b.data.page) ? 400 : 403 });
  return Response.json({ ok: true, id: r.id });
});
