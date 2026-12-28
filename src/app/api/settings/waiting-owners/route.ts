import { body, route } from '@/lib/http';
import { OwnersIn, setWaitingOwners } from '@/lib/waiting-owners';

/** „Rád vár”: melyik téma kihez kerüljön – csak admin. */
export const PUT = route(async (req, u) => {
  const b = OwnersIn.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen téma vagy felhasználó.' }, { status: 400 });
  await setWaitingOwners(b.data.owners, u.id);
  return Response.json({ ok: true });
}, { admin: true });
