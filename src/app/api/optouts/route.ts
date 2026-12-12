import { z } from 'zod';
import { body, route } from '@/lib/http';
import { addOptout, decideOptout, listOptouts, removeOptout } from '@/lib/optout';

const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), pattern: z.string().min(3).max(320), note: z.string().max(300).default('') }),
  z.object({ action: z.literal('approve'), id: z.string().uuid() }),
  z.object({ action: z.literal('reject'), id: z.string().uuid() }),
  z.object({ action: z.literal('remove'), id: z.string().uuid() }),
]);

/** Leiratkozási lista – Admin és Csapattag (a Levelek területhez kötve, lásd permissions.apiArea). */
export const GET = route(async () => Response.json({ items: await listOptouts() }));
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const d = b.data;
  if (d.action === 'add') return Response.json({ ok: true, id: await addOptout(d.pattern, d.note, u.id) });
  if (d.action === 'remove') await removeOptout(d.id, u.id);
  else await decideOptout(d.id, d.action === 'approve', u.id);
  return Response.json({ ok: true });
});
