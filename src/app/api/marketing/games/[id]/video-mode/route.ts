import { badId, body, route } from '@/lib/http';
import { ModeInput, setVideoMode } from '@/lib/video-publish';

/** Hogyan mennek ki a jóváhagyott videók (gomb / heti terv / automatikus). Csak admin. */
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = ModeInput.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  await setVideoMode(id, b.data, u);
  return Response.json({ ok: true });
}, { admin: true });
