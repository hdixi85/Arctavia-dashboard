import { z } from 'zod';
import { importCsv } from '@/lib/games/scout';
import { body, route } from '@/lib/http';

const B = z.object({ text: z.string().min(3).max(500_000) });
/** CSV-import (legfeljebb 500 sor). */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Üres vagy túl nagy CSV.' }, { status: 400 });
  return Response.json({ ok: true, ...(await importCsv(b.data.text, u.id)) });
});
