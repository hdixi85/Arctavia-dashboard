import { z } from 'zod';
import { route, body } from '@/lib/http';
import { setStop, stopsView } from '@/lib/stops';
import { ConflictError } from '@/lib/errors';

const Body = z.object({ key: z.enum(['email', 'spend', 'workers', 'publish', 'slack']), on: z.boolean(), reason: z.string().max(300).optional() });

/** 20. Vészleállítás. GET: állapot. POST: be (Admin, Csapattag) / ki (csak admin). */
export const GET = route(async () => Response.json(await stopsView()));
export const POST = route(async (req, u) => {
  const p = Body.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Hibás kérés.' }, { status: 400 });
  try {
    await setStop(p.data.key, p.data.on, u, p.data.reason);
  } catch (e) {
    if (e instanceof ConflictError) return Response.json({ error: e.message, code: e.code }, { status: 403 });
    throw e;
  }
  return Response.json(await stopsView());
});
