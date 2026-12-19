import { z } from 'zod';
import { addEntry, budgetView, STATUSES } from '@/lib/marketing-budget';
import { badId, body, route } from '@/lib/http';

/** Marketingbüdzsé (V1.8 10.): nézet (GET ?month=YYYY-MM) és új tétel (POST). Admin és Csapattag (a jogosultságot a proxy és a lib is ellenőrzi). Csak napló – fizetés nincs. */
const deny = (role: string) => role !== 'admin' && role !== 'csapattag';
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (deny(u.role)) return Response.json({ error: 'Ehhez Admin vagy Csapattag kell.' }, { status: 403 });
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json(await budgetView(id, new URL(req.url).searchParams.get('month')));
});
const B = z.object({
  month: z.string().regex(/^\d{4}-\d{2}/), status: z.enum(STATUSES), platform: z.string().trim().min(1).max(60), campaign: z.string().max(120).optional(), partner: z.string().max(120).optional(),
  amount: z.number().positive().finite(), currency: z.string().trim().length(3), fxRateToHuf: z.number().positive().finite().nullable().optional(), fxDate: z.string().nullable().optional(),
  note: z.string().max(500).optional(), approveOverBudget: z.boolean().optional(), approvalReason: z.string().max(500).optional(),
});
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (deny(u.role)) return Response.json({ error: 'Ehhez Admin vagy Csapattag kell.' }, { status: 403 });
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json(await addEntry(id, b.data, u));
});
