import { z } from 'zod';
import { updateCampaign } from '@/lib/marketing';
import { badId, body, route } from '@/lib/http';

const s = z.string().max(600).optional();
const B = z.object({
  brief: z.object({ usp: s, audience: s, cta: s, timezone: s, deadline: s, embargo: s, materials: s, approver: s, kpi: s, language: s, storeLink: s }).optional(),
  calendar: z.array(z.object({ day: z.number().int().min(1).max(60), channel: z.string().max(20), task: z.string().max(200), owner: z.string().max(80), done: z.boolean() })).max(60).optional(),
  status: z.enum(['tervezet', 'pilot', 'lezart']).optional(),
});
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await updateCampaign(id, b.data, u.id);
  return Response.json({ ok: true });
});
