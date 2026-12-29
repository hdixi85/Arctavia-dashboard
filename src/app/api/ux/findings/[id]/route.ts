import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { decideUx } from '@/lib/ux';

const B = z.object({ decision: z.enum(['javitsuk', 'nem_kell']).nullable() });
/** Döntés egy használhatósági javaslatról: Javítsuk / Nem kell / visszavonás – csak admin. A döntés semmit nem épít meg magától. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params, b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await decideUx(id, b.data.decision, u);
  return Response.json({ ok: true });
}, { admin: true });
