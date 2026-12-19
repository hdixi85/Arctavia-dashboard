import { z } from 'zod';
import { setPortfolioCap } from '@/lib/marketing-budget';
import { body, route } from '@/lib/http';

/** Havi portfólió-plafon az összes játék marketingköltésére (nem kötelező; null = nincs) – csak admin. */
const B = z.object({ capHuf: z.number().min(0).finite().nullable() });
export const PUT = route(async (req, u) => {
  if (u.role !== 'admin') return Response.json({ error: 'Csak admin.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  await setPortfolioCap(b.data.capHuf, u.id);
  return Response.json({ ok: true });
});
