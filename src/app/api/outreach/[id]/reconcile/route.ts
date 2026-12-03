import { z } from 'zod';
import { reconcileOutreach } from '@/lib/outreach';
import { badId, body, route } from '@/lib/http';

/** Bizonytalan küldés visszaellenőrzése. */
const B = z.object({ version: z.number().int().optional() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse((await body(req)) ?? {});
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ ok: true, ...(await reconcileOutreach(id, u.id)) });
});
