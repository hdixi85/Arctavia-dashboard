import { addVideo, VideoInput } from '@/lib/marketing-video';
import { badId, body, route } from '@/lib/http';

/** Videó felvétele: régi (tanuláshoz) vagy új (pontozás kiposztolás előtt). A fájlt az app nem tárolja és nem tölti le. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = VideoInput.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  return Response.json({ ok: true, id: await addVideo(id, b.data, u) });
});
