import { ProfilePatch, refreshStoreFacts, updateProfile } from '@/lib/marketing-plan';
import { badId, body, route } from '@/lib/http';

type P = { params: Promise<{ id: string }> };
/** Marketingprofil módosítása (jogok, felelős: admin; állítások, embargó, aktiválás: jóváhagyó). */
export const PUT = route<P>(async (req, u, { params }) => {
  const { id } = await params;
  const b = ProfilePatch.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  await updateProfile(id, b.data, u);
  return Response.json({ ok: true });
});
/** A hivatalos bolti adatok frissítése most. */
export const POST = route<P>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  if (!(await refreshStoreFacts(id))) return Response.json({ error: 'Nincs Steam- vagy Quest-link a játékhoz, vagy a bolt most nem válaszolt.' }, { status: 409 });
  return Response.json({ ok: true });
});
