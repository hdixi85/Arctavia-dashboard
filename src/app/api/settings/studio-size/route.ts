import { z } from 'zod';
import { body, route } from '@/lib/http';
import { saveStudioLimit, studioLimit } from '@/lib/studio-size';

/** „Túl nagy stúdió” határa (Dani 2026-12-28) – csak admin. */
const In = z.object({ usd: z.number().int().min(10_000).max(1_000_000_000) });
export const GET = route(async () => Response.json({ usd: await studioLimit() }), { admin: true });
export const PUT = route(async (req, u) => {
  const b = In.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Adj meg egy egész számot, legalább 10 000 USD-t.' }, { status: 400 });
  await saveStudioLimit(b.data.usd, u.id);
  return Response.json({ ok: true });
}, { admin: true });
