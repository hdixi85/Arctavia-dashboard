import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { testerAct } from '@/lib/tester-tasks';

const B = z.object({ action: z.enum(['kesz', 'elakadt', 'megjegyzes']), note: z.string().max(500).default(''), version: z.string().datetime() });
/** A Tesztelő saját sima feladata: kész / elakadt / megjegyzés. Más feladatához nem fér hozzá (a lib a felelőst ellenőrzi). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hibás kérés.' }, { status: 400 });
  await testerAct(id, b.data, u);
  return Response.json({ ok: true });
});
