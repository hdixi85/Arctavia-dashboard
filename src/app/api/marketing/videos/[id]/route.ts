import { VideoAction, videoAction } from '@/lib/marketing-video';
import { badId, body, route } from '@/lib/http';

/** Egy videó: sikertelen átnézés újraindítása, levétel a listáról. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = VideoAction.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  await videoAction(id, b.data, u);
  return Response.json({ ok: true });
});
