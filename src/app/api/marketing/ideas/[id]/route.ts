import { IdeaAction, ideaAction } from '@/lib/marketing-video';
import { badId, body, route } from '@/lib/http';

/** Egy videóötlet: felvesszük, elvetjük, másikat kérünk. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = IdeaAction.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  await ideaAction(id, b.data, u);
  return Response.json({ ok: true });
});
