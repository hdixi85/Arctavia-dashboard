import { z } from 'zod';
import { markRead } from '@/lib/reminders';
import { body, route } from '@/lib/http';
const B = z.object({ id: z.string().uuid().optional() });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  await markRead(u.id, b.success ? b.data.id : undefined);
  return Response.json({ ok: true });
});
