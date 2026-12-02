import { z } from 'zod';
import { createCampaign } from '@/lib/marketing';
import { body, route, UUID } from '@/lib/http';

const s = z.string().max(600).optional();
const B = z.object({ gameId: z.string().regex(UUID), brand: z.enum(['arctavia', 'xreal']), brief: z.object({ usp: s, audience: s, cta: s, timezone: s, deadline: s, embargo: s, materials: s, approver: s, kpi: s, language: s, storeLink: s }) });
/** Új kampány (brief + kéthetes pilotnaptár). Az indítás nem külső közzététel. */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Válassz játékot és márkát.' }, { status: 400 });
  return Response.json({ ok: true, id: await createCampaign(b.data.gameId, b.data.brand, b.data.brief, u.id) });
});
