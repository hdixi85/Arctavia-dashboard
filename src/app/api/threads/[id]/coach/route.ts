import { z } from 'zod';
import { requestCoach } from '@/lib/coach';
import { badId, body, route } from '@/lib/http';

// 5.2 „Mit változtassak?” egy levélkártyán – a chat (Claude) dolgozza fel; nem küld semmit.
const Input = z.object({ text: z.string().max(1500) });

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  const p = Input.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Érvénytelen adatok.' }, { status: 400 });
  return Response.json({ ok: true, id: await requestCoach(id, p.data.text, u) });
});
