import { z } from 'zod';
import { threadAction } from '@/lib/inbox';
import { badId, body, route } from '@/lib/http';

const Action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('kesobbre'), until: z.string().min(10) }),
  z.object({ type: z.literal('nem_igenyel') }),
  z.object({ type: z.literal('visszasorol') }),
  z.object({ type: z.literal('kezi_valasz') }),
  z.object({ type: z.literal('priority'), value: z.enum(['surgos', 'fontos', 'alacsony']), reason: z.string().max(200).optional() }),
  z.object({ type: z.literal('torles') }),
  z.object({ type: z.literal('visszaallit') }),
  z.object({ type: z.literal('category'), value: z.enum(['normal', 'tajekoztato']) }),
  z.object({ type: z.literal('link'), projectId: z.string().uuid().nullable() }),
]);

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  const a = Action.safeParse(await body(req));
  if (!a.success) return Response.json({ error: 'Érvénytelen művelet.' }, { status: 400 });
  const r = await threadAction(id, a.data, u.id);
  return Response.json({ ok: true, closedProject: r.closedProject });
});
