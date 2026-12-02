import { z } from 'zod';
import { sendDigest } from '@/lib/digest';
import { badId, body, route } from '@/lib/http';

/** Küldés Márknak és az info@ címre – csak a felhasználó kifejezett jóváhagyásával (confirm: true a megerősítő ablakból). */
const B = z.object({ body: z.string().min(1).max(50_000).nullable(), confirm: z.literal(true) });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés (megerősítés szükséges).' }, { status: 400 });
  try {
    const d = await sendDigest(id, b.data.body, u.id);
    return Response.json({ ok: true, to: d.recipients });
  } catch (e) {
    if ((e as Error).name === 'ConflictError') throw e;
    return Response.json({ error: 'A küldés nem sikerült: ' + (e as Error).message.slice(0, 200) }, { status: 502 });
  }
});
