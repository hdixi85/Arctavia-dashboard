import { z } from 'zod';
import { updateDeal } from '@/lib/creators/deals';
import { badId, body, route } from '@/lib/http';

const Cost = z.object({ amount: z.number().positive().max(1e9), currency: z.string().trim().length(3), fxRateToHuf: z.number().positive().nullable().optional(),
  fxDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), approveOverBudget: z.boolean().optional(), approvalReason: z.string().max(500).optional() });
const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), status: z.enum(['megallapodva', 'elmaradt']) }),
  z.object({ action: z.literal('teljesitve'), contentUrl: z.string().trim().max(500), disclosureOk: z.boolean() }),
  z.object({ action: z.literal('koltseg'), cost: Cost }),
]);
/** Állapotváltás, teljesítés (megjelent tartalom + ember által ellenőrzött hirdetésjelölés), utólagos költség – csak Admin és Csapattag. */
export const POST = route<{ params: Promise<{ id: string; dealId: string }> }>(async (req, u, { params }) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Ehhez Admin vagy Csapattag kell.' }, { status: 403 });
  const { id, dealId } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || badId(dealId) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json({ ok: true, ...(await updateDeal(id, dealId, b.data, u)) });
});
