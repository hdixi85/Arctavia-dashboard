import { z } from 'zod';
import { body, route } from '@/lib/http';
import { setUxDaily, setUxEnabled } from '@/lib/ux';

const B = z.union([z.object({ enabled: z.boolean() }).strict(), z.object({ daily: z.boolean() }).strict()]);
/** Használat rögzítése be / ki (alapból KI), napi vagy heti lista (alapból napi) – csak admin. */
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  if ('daily' in b.data) await setUxDaily(b.data.daily, u);
  else await setUxEnabled(b.data.enabled, u);
  return Response.json({ ok: true, ...b.data });
}, { admin: true });
