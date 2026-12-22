import { addItem, ItemFields, PackageAction, packageAction } from '@/lib/marketing-plan';
import { badId, body, route } from '@/lib/http';

type P = { params: Promise<{ id: string }> };
/** A csomag jóváhagyása (egy gombbal, pontosan a látott tartalomra) vagy elutasítása. Semmi nem megy ki magától. */
export const POST = route<P>(async (req, u, { params }) => {
  const { id } = await params;
  const b = PackageAction.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet (elutasításnál írd le röviden, miért).' }, { status: 400 });
  return Response.json({ ok: true, ...(await packageAction(id, b.data, u)) });
});
/** Saját poszt hozzáadása a csomaghoz (jóváhagyott csomagnál külön jóváhagyás kell rá). */
export const PUT = route<P>(async (req, u, { params }) => {
  const { id } = await params;
  const b = ItemFields.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  return Response.json({ ok: true, id: await addItem(id, b.data, u) });
});
