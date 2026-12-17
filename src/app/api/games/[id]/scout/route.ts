import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { decideScout } from '@/lib/scout-vr';

const B = z.object({ decision: z.enum(['erdekel', 'nem_erdekel']).nullable() });
/**
 * Felderített Quest-játék: „Érdekel” / „Nem érdekel” – módosítható (null = visszavonás), a története megmarad.
 * Levelet nem ír és nem küld. Csak Admin és Csapattag dönthet.
 */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Csak Admin vagy Csapattag dönthet.' }, { status: 403 });
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json(await decideScout(id, b.data.decision, u.id));
});
