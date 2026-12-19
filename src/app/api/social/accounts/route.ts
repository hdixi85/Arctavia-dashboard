import { AccountInput, addAccount } from '@/lib/social';
import { body, route } from '@/lib/http';

/** Social fiók felvétele – csak admin (a lib ellenőrzi). Jelszót, tokent nem kér. */
export const POST = route(async (req, u) => {
  const b = AccountInput.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json({ ok: true, id: await addAccount(b.data, u) });
});
