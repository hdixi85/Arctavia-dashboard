import { z } from 'zod';
import { createReminderDraft } from '@/lib/outreach';
import { badId, body, route } from '@/lib/http';

/** Emlékeztető-piszkozat egy válasz nélküli megkereséshez. */
const B = z.object({ version: z.number().int().optional() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse((await body(req)) ?? {});
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ ok: true, id: await createReminderDraft(id, u.id) });
});
