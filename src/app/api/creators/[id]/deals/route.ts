import { z } from 'zod';
import { createDeal, dealsForCreator } from '@/lib/creators/deals';
import { badId, body, route, UUID } from '@/lib/http';

/** Fizetett creator-együttműködések (V1.8 11. + 20.) – csak Admin és Csapattag (költség). Az app nem fizet, nem küld. */
const Cost = z.object({ amount: z.number().positive().max(1e9), currency: z.string().trim().length(3), fxRateToHuf: z.number().positive().nullable().optional(),
  fxDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), approveOverBudget: z.boolean().optional(), approvalReason: z.string().max(500).optional() });
const B = z.object({ gameId: z.string().regex(UUID), platform: z.string().trim().min(1).max(60), deliverable: z.string().trim().min(3).max(500),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), trackingUrl: z.string().trim().max(500).nullable().optional(), note: z.string().max(1000).optional(), cost: Cost.nullable().optional() });

const allowed = (r: string) => r === 'admin' || r === 'csapattag';
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  if (!allowed(u.role)) return Response.json({ error: 'Ehhez Admin vagy Csapattag kell.' }, { status: 403 });
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ items: await dealsForCreator(id, u) });
});
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (!allowed(u.role)) return Response.json({ error: 'Ehhez Admin vagy Csapattag kell.' }, { status: 403 });
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Add meg a játékot, a platformot és hogy mit vállalt.' }, { status: 400 });
  return Response.json({ ok: true, ...(await createDeal(id, b.data, u)) });
});
