import { badId, body, route } from '@/lib/http';
import { QueueInput, queueVideo } from '@/lib/video-publish';

/** Jóváhagyott videó kitétele egy helyre. Csak admin. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = QueueInput.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  return Response.json({ id: await queueVideo(id, b.data, u) });
}, { admin: true });
