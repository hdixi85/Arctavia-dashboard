import { z } from 'zod';
import { body, route } from '@/lib/http';
import { autoKeySettings, setAutoKey } from '@/lib/qa-key-auto';

/** Automatikus tesztkulcs-kiadás 12 órás javaslattal (migráció 106) – csak admin állítja. */
export const GET = route(async () => Response.json(await autoKeySettings()), { admin: true });
const B = z.object({ enabled: z.boolean().optional(), dailyMax: z.number().int().min(1).max(50).optional() });
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok (a napi határ 1 és 50 közötti egész szám).' }, { status: 400 });
  return Response.json({ ok: true, ...(await setAutoKey(b.data, u)) });
}, { admin: true });
