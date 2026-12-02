import { z } from 'zod';
import { createOutreachDrafts } from '@/lib/marketing';
import { body, route, UUID } from '@/lib/http';

/** Megkeresés-piszkozatok kijelölt creatoroknak (egyenként; semmi nem megy ki). */
const B = z.object({ creatorIds: z.array(z.string().regex(UUID)).min(1).max(20), gameId: z.string().regex(UUID), goal: z.enum(['bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett']),
  brand: z.enum(['arctavia', 'xreal']), embargoAt: z.string().datetime().nullable().optional() });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Válassz creatort, játékot és célt.' }, { status: 400 });
  try { return Response.json({ ok: true, ...(await createOutreachDrafts(b.data.creatorIds, b.data.gameId, b.data.goal, b.data.brand, b.data.embargoAt ?? null, u.id)) }); }
  catch (e) { if ((e as Error).name === 'ConflictError') throw e; return Response.json({ error: (e as Error).message.slice(0, 200) }, { status: 502 }); }
});
