import { z } from 'zod';
import { body, route } from '@/lib/http';
import { setUxEnabled } from '@/lib/ux';

const B = z.object({ enabled: z.boolean() });
/** Használat rögzítése be / ki – alapból KI, csak admin. */
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  await setUxEnabled(b.data.enabled, u);
  return Response.json({ ok: true, enabled: b.data.enabled });
}, { admin: true });
