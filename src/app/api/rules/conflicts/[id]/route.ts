import { z } from 'zod';
import { decideConflict } from '@/lib/coach';
import { badId, body, route } from '@/lib/http';

/** Ütköző szabályok döntése – csak admin (a decideConflict ellenőrzi): az egyik kikapcsolása, vagy „nem ütközik”. */
const Act = z.object({ action: z.enum(['a_ki', 'b_ki', 'nem_utkozes']) });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen ütközés.' }, { status: 404 });
  const p = Act.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Érvénytelen művelet.' }, { status: 400 });
  await decideConflict(id, p.data.action, u);
  return Response.json({ ok: true });
});
