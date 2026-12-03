import { z } from 'zod';
import { updateOutreach } from '@/lib/outreach';
import { badId, body, route, UUID } from '@/lib/http';

const B = z.object({ expectedVersion: z.number().int(), subject: z.string().max(140).optional(), body: z.string().max(5000).optional(), keyNote: z.string().max(300).optional(),
  embargoAt: z.string().datetime().nullable().optional(), gameId: z.string().regex(UUID).optional(), cc: z.array(z.string().max(200)).max(5).optional() });
/** Szerkesztés / játékcsere: új verzió, a jóváhagyás elvész. */
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const { expectedVersion, ...p } = b.data;
  try { return Response.json({ ok: true, version: await updateOutreach(id, expectedVersion, p, u.id) }); }
  catch (e) { if ((e as Error).name === 'ConflictError') throw e; return Response.json({ error: (e as Error).message.slice(0, 200) }, { status: 502 }); }
});
