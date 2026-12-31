import { z } from 'zod';
import { body, route } from '@/lib/http';
import { outreachAuto, setOutreachAuto } from '@/lib/outreach-auto';

/** Creator-megkeresés 12 órás automatikus küldése (migráció 149) – csak admin állítja. */
export const GET = route(async () => Response.json(await outreachAuto()), { admin: true });
const B = z.object({ enabled: z.boolean().optional(), dailyMax: z.number().int().min(1).max(25).optional() });
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok (a napi határ 1 és 25 közötti egész szám).' }, { status: 400 });
  return Response.json({ ok: true, ...(await setOutreachAuto(b.data, u.id)) });
}, { admin: true });
