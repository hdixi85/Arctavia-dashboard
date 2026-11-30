import { z } from 'zod';
import { updateReminder } from '@/lib/reminders';
import { badId, body, route } from '@/lib/http';
const B = z.object({ title: z.string().max(300).optional(), nextAt: z.string().optional(), recurrence: z.enum(['egyszeri', 'naponta', 'munkanaponta', 'hetente', 'havonta']).optional(), delete: z.boolean().optional() });
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await updateReminder(id, b.data, u.id);
  return Response.json({ ok: true });
});
