import { badId, body, route } from '@/lib/http';
import { PubAction, pubAction } from '@/lib/video-publish';

/** Kitétel visszavonása, újrapróbálása, a kézzel kitett poszt linkje. Csak admin. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = PubAction.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  await pubAction(id, b.data, u);
  return Response.json({ ok: true });
}, { admin: true });
