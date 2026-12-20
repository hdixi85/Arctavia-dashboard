import { z } from 'zod';
import { body, route } from '@/lib/http';
import { autoAssignEnabled, setAutoAssign } from '@/lib/qa-auto';

/** Automatikus tesztelő-kiosztás (V1.8 8.) – alapból KI; csak admin kapcsolja. */
export const GET = route(async () => Response.json({ enabled: await autoAssignEnabled() }), { admin: true });
const B = z.object({ enabled: z.boolean() });
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  await setAutoAssign(b.data.enabled, u);
  return Response.json({ ok: true, enabled: b.data.enabled });
}, { admin: true });
