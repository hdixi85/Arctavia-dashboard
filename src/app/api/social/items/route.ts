import { addManualItem, ManualItem } from '@/lib/social';
import { body, route } from '@/lib/http';

/** Social Inbox: kézi felvétel (bemásolt komment / üzenet). Admin és Csapattag (a proxy és a lib is ellenőrzi). Semmit nem küld. */
export const POST = route(async (req, u) => {
  const b = ManualItem.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json({ ok: true, id: await addManualItem(b.data, u) });
});
