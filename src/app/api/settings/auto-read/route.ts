import { z } from 'zod';
import { setAutoRead } from '@/lib/auto-read';
import { body, route } from '@/lib/http';

const B = z.object({ on: z.boolean() });
/** Feldolgozott levél automatikusan olvasott (itt és a Gmailben) – csak admin. */
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen érték.' }, { status: 400 });
  await setAutoRead(b.data.on, u.id);
  return Response.json({ ok: true });
}, { admin: true });
