import { z } from 'zod';
import { AUTO_READ_MODES, setAutoRead } from '@/lib/auto-read';
import { body, route } from '@/lib/http';

/** {mode: 'ki' | 'nem_kell' | 'minden'} (a régi {on: true|false} is érvényes = minden / ki). */
const B = z.union([z.object({ mode: z.enum(AUTO_READ_MODES) }), z.object({ on: z.boolean() })]);
/** Automatikus olvasottság (itt és a Gmailben) – csak admin. */
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen érték.' }, { status: 400 });
  await setAutoRead('mode' in b.data ? b.data.mode : b.data.on, u.id);
  return Response.json({ ok: true });
}, { admin: true });
