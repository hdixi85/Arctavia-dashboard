import { z } from 'zod';
import { addGameByLink } from '@/lib/games/scout';
import { body, route } from '@/lib/http';

/** Kézi felvitel store-linkkel (vagy névvel + bármilyen linkkel). Ha már megvan, nem duplikál. */
const B = z.object({ url: z.string().url().max(600), name: z.string().max(120).default('') });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Adj meg egy érvényes linket.' }, { status: 400 });
  try { return Response.json({ ok: true, ...(await addGameByLink(b.data.url, b.data.name, u.id)) }); }
  catch (e) { return Response.json({ error: (e as Error).message.slice(0, 200) }, { status: 400 }); }
});
