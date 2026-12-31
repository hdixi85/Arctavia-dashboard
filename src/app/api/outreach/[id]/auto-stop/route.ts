import { z } from 'zod';
import { stopOutreachAuto } from '@/lib/outreach-auto';
import { badId, body, route } from '@/lib/http';

/** „Ne küldd magától” – a 12 órás automatikus küldés leállítása egy levélnél. */
const B = z.object({ version: z.number().int().optional() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse((await body(req)) ?? {});
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await stopOutreachAuto(id, u.id); return Response.json({ ok: true });
});
