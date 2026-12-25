import { addProfile, ProfileAdd } from '@/lib/marketing-plan';
import { body, route } from '@/lib/http';

/** Marketingprofil létrehozása meglévő játékhoz vagy Steam-linkből (csak admin). */
export const POST = route(async (req, u) => {
  const b = ProfileAdd.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json({ ok: true, gameId: await addProfile(b.data, u) });
});
