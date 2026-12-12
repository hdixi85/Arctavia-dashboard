import { z } from 'zod';
import { requestDiscovery } from '@/lib/influencers/discovery';
import { body, route } from '@/lib/http';

const B = z.object({ hardware: z.enum(['vr', 'psvr', 'pc']), target: z.number().int().min(5).max(200).optional(), queries: z.string().max(2000).optional(),
  twitchGames: z.string().max(2000).optional(), language: z.string().regex(/^[a-z]{2}$/).default('en') });

/** Mély creator-felderítés indítása (YouTube / Twitch hivatalos API, AI nélkül; a háttérfolyamat lépésenként futtatja). Senkit nem keres meg. */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Válassz célhardvert; a darabszám 5 és 200 között lehet.' }, { status: 400 });
  return Response.json({ ok: true, id: await requestDiscovery(b.data, u.id) });
});
