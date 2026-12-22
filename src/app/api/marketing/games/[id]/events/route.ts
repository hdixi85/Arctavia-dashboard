import { addEvent, EventInput, removeEvent } from '@/lib/marketing-plan';
import { badId, body, route } from '@/lib/http';

type P = { params: Promise<{ id: string }> };
/** Naptári esemény felvétele. */
export const POST = route<P>(async (req, u, { params }) => {
  const { id } = await params;
  const b = EventInput.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Adj meg címet és érvényes dátumot.' }, { status: 400 });
  return Response.json({ ok: true, id: await addEvent(id, b.data, u) });
});
export const DELETE = route<P>(async (req, u, { params }) => {
  const { id } = await params;
  const b = await body<{ id?: string }>(req);
  if (badId(id) || !b?.id || badId(b.id)) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  await removeEvent(id, b.id, u);
  return Response.json({ ok: true });
});
