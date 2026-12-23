import { z } from 'zod';
import { body, route } from '@/lib/http';
import { DIVISIONS } from '@/lib/division-util';
import { assignTasks } from '@/lib/divisions';

const B = z.object({ items: z.array(z.object({ id: z.string().uuid(), to: z.union([z.enum([...DIVISIONS, 'vissza']), z.string().uuid()]), note: z.string().max(1000).optional() })).min(1).max(100) });
/** Feladat(ok) kiosztása divíziónak vagy embernek; „vissza” = visszavétel a divíziótól. */
export const POST = route(async (req, u) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Feladatot Admin vagy Csapattag oszthat ki.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás kérés.' }, { status: 400 });
  const results = await assignTasks(b.data.items, u.id);
  if (results.length === 1 && !results[0].ok) return Response.json({ error: results[0].reason, results }, { status: 409 });
  return Response.json({ results });
});
