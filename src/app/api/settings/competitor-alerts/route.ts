import { z } from 'zod';
import { setThresholds } from '@/lib/games/competitor-alerts';
import { body, route } from '@/lib/http';

const B = z.object({
  enabled: z.boolean(),
  pctPoints: z.number().finite().min(1).max(50),
  minReviews: z.number().int().min(5).max(10000),
  jumpFactor: z.number().finite().min(1.5).max(20),
});
/** Versenytárs-jelzések küszöbei (csak admin). */
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen érték: ' + b.error.issues.map((i) => i.path.join('.')).join(', ') }, { status: 400 });
  await setThresholds(b.data, u.id);
  return Response.json({ ok: true });
}, { admin: true });
