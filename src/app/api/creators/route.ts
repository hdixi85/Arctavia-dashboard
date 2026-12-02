import { z } from 'zod';
import { addCreator } from '@/lib/creators';
import { body, route } from '@/lib/http';

const B = z.object({ url: z.string().url().max(600), name: z.string().max(120).optional(), followers: z.number().int().min(0).nullable().optional(), country: z.string().max(2).optional(),
  languages: z.array(z.string().max(10)).max(6).optional(), focus: z.array(z.string().max(40)).max(10).optional(), businessEmail: z.string().max(200).optional(), emailSource: z.string().max(600).optional() });
/** Creator felvétele csatorna-linkkel (YouTube-nál API-ból, ha van kulcs). Nem duplikál. */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Adj meg egy érvényes csatorna-linket.' }, { status: 400 });
  try { return Response.json({ ok: true, ...(await addCreator(b.data, u.id)) }); }
  catch (e) { return Response.json({ error: (e as Error).message.slice(0, 200) }, { status: 400 }); }
});
