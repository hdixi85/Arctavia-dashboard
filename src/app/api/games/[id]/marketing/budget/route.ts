import { z } from 'zod';
import { setBudget } from '@/lib/marketing-budget';
import { badId, body, route } from '@/lib/http';

/** Játék havi marketingkerete – csak admin. */
const B = z.object({ month: z.string().regex(/^\d{4}-\d{2}/), amountHuf: z.number().min(0).finite(), note: z.string().max(300).optional() });
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (u.role !== 'admin') return Response.json({ error: 'Marketingkeretet csak admin állíthat be.' }, { status: 403 });
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  await setBudget(id, b.data.month, b.data.amountHuf, b.data.note ?? '', u);
  return Response.json({ ok: true });
});
