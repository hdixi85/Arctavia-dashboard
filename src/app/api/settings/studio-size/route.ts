import { z } from 'zod';
import { body, route } from '@/lib/http';
import { pubLimits, saveStudioLimit } from '@/lib/studio-size';

/** „Túl nagy stúdió” határa (Dani 2026-12-28) – csak admin. */
const In = z.object({ usd: z.number().int().min(10_000).max(1_000_000_000), games: z.number().int().min(1).max(1000).optional() });
export const GET = route(async () => Response.json(await pubLimits()), { admin: true });
export const PUT = route(async (req, u) => {
  const b = In.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Adj meg egész számokat: legalább 10 000 USD-t és legalább 1 játékot.' }, { status: 400 });
  await saveStudioLimit(b.data.usd, u.id, b.data.games);
  return Response.json({ ok: true });
}, { admin: true });
