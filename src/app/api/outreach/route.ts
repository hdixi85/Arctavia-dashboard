import { z } from 'zod';
import { createOutreachDrafts } from '@/lib/outreach';
import { body, route, UUID } from '@/lib/http';

export const maxDuration = 300;
/** Megkeresés-piszkozatok a kijelölt (akár az összes szűrt) creatornak – mindenki külön, szerkeszthető piszkozatot kap; semmi nem megy ki. */
const B = z.object({ creatorIds: z.array(z.string().regex(UUID)).min(1).max(200), gameId: z.string().regex(UUID), goal: z.enum(['bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett']),
  brand: z.enum(['arctavia', 'xreal']), embargoAt: z.string().datetime().nullable().optional(), channel: z.enum(['email', 'x', 'instagram', 'discord', 'tiktok', 'egyeb']).optional(),
  templateId: z.string().regex(UUID).nullable().optional(), mode: z.enum(['ai', 'sablon', 'sablon_ai']).optional(), ccMark: z.boolean().optional() });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Válassz creatort, játékot és célt.' }, { status: 400 });
  const d = b.data;
  try { return Response.json({ ok: true, ...(await createOutreachDrafts(d.creatorIds, d.gameId, d.goal, d.brand, d.embargoAt ?? null, u.id, { channel: d.channel, templateId: d.templateId, mode: d.mode, ccMark: d.ccMark })) }); }
  catch (e) { if ((e as Error).name === 'ConflictError') throw e; return Response.json({ error: (e as Error).message.slice(0, 200) }, { status: 502 }); }
});
