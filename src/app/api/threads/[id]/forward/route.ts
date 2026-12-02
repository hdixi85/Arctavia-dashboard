import { z } from 'zod';
import { forwardToTeam } from '@/lib/forward';
import { badId, body, route } from '@/lib/http';

const B = z.object({ note: z.string().max(2000) });
/** Továbbítás Márknak (megerősítés után, a felületről). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  try {
    const r = await forwardToTeam(id, b.data.note, u.id);
    return Response.json({ ok: true, to: r.to });
  } catch (e) {
    if ((e as Error).name === 'ConflictError') throw e;
    return Response.json({ error: 'A továbbítás nem sikerült: ' + (e as Error).message.slice(0, 200) }, { status: 502 });
  }
});
