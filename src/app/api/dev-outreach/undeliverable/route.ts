import { z } from 'zod';
import { body, route } from '@/lib/http';
import { clearUndeliverable } from '@/lib/dev-outreach';

const B = z.object({ email: z.string().trim().email().max(200) });
/** Cím levétele a kézbesíthetetlen címek közül (pl. tévedés, vagy a cím azóta működik). Csak admin. */
export const POST = route(async (req, u) => {
  if (u.role !== 'admin') return Response.json({ error: 'Ezt csak admin teheti meg.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen cím.' }, { status: 400 });
  await clearUndeliverable(b.data.email, u.id);
  return Response.json({ ok: true });
});
