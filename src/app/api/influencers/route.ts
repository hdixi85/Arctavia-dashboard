import { z } from 'zod';
import { listSearches, requestSearch } from '@/lib/influencers';
import { body, route, UUID } from '@/lib/http';

const B = z.object({ hardware: z.enum(['vr', 'psvr', 'pc']), channels: z.array(z.enum(['youtube', 'tiktok', 'instagram', 'x', 'twitch', 'sajto', 'egyeb'])).min(1).max(7),
  language: z.string().max(10).default('en'), perChannel: z.number().int().min(5).max(100).default(30), refreshKnown: z.boolean().default(false),
  gameId: z.string().regex(UUID).nullable().optional() });
export const GET = route(async () => Response.json({ items: await listSearches() }));
/** Új influencer-keresés (a háttérfolyamat futtatja; demóban azonnal kész). Senkit nem keres meg. */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Válassz célhardvert és legalább egy csatornát.' }, { status: 400 });
  return Response.json({ ok: true, id: await requestSearch(b.data, u.id) });
});
