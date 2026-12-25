import { ItemAction, itemAction } from '@/lib/marketing-plan';
import { badId, body, route } from '@/lib/http';

/** Egy poszt: átírás, kihagyás, visszavétel, javítás kérése a Claude-tól, „Kitettem” (linkkel). Az app nem publikál. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = ItemAction.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  return Response.json({ ok: true, ...(await itemAction(id, b.data, u)) });
});
