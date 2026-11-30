import { z } from 'zod';
import { setTodo } from '@/lib/projects';
import { badId, body, route } from '@/lib/http';
const B = z.object({ done: z.boolean().optional(), title: z.string().max(300).optional(), dueAt: z.string().nullable().optional(), owner: z.string().max(300).optional(), deleted: z.boolean().optional() });
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await setTodo(id, b.data, u.id);
  return Response.json({ ok: true });
});
