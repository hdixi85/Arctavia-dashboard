import { ItemAction, itemAction } from '@/lib/social';
import { badId, body, route } from '@/lib/http';

/** Social Inbox tétel: válasz mentése, „Elküldtem kézzel”, nem kell válasz, visszanyitás, átírás kérése a Claude-tól, feladat, törlés (csak az appból). Az app semmit nem küld. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = ItemAction.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json({ ok: true, ...(await itemAction(id, b.data, u)) });
});
