import { z } from 'zod';
import { setBlocked } from '@/lib/creators';
import { badId, body, route } from '@/lib/http';
import { canSendMail } from '@/lib/permissions';

/** Tiltólista / leiratkozás: a blokkolt creator nem kereshető meg. */
const B = z.object({ blocked: z.boolean(), reason: z.string().max(200).default('') });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (!canSendMail(u)) return Response.json({ error: 'A tiltólistát csak Admin vagy Csapattag kezeli.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await setBlocked(id, b.data.blocked, b.data.reason, u.id);
  return Response.json({ ok: true });
});
