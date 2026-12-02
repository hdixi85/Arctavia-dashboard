import { z } from 'zod';
import { saveDigestBody } from '@/lib/digest';
import { badId, body, route } from '@/lib/http';

const B = z.object({ body: z.string().min(1).max(50_000) });
/** A tervezet szövegének mentése (kézi szerkesztés). */
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ ok: true, digest: await saveDigestBody(id, b.data.body, u.id) });
});
