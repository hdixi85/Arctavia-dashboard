import { z } from 'zod';
import { approveOutreach } from '@/lib/marketing';
import { badId, body, route } from '@/lib/http';

/** Jóváhagyás a megtekintett verzióra (a küldés a 2. körben, külön megerősítéssel). */
const B = z.object({ version: z.number().int() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ ok: true, ...(await approveOutreach(id, b.data.version, u.id)) });
});
