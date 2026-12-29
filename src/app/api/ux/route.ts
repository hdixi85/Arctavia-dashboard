import { body, route } from '@/lib/http';
import { recordUx, UxBatch, uxEnabled } from '@/lib/ux';

/** Használat rögzítése (kötegelve): bármely belépett felhasználó a saját lépéseit küldi. 202 = a rögzítés ki van kapcsolva, a böngésző abbahagyja. */
export const POST = route(async (req, u) => {
  if (!(await uxEnabled())) return Response.json({ off: true }, { status: 202 });
  const b = UxBatch.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  return Response.json({ ok: true, saved: await recordUx(b.data, u.role) });
});
