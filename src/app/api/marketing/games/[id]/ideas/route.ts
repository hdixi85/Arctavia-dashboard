import { z } from 'zod';
import { requestIdea } from '@/lib/marketing-video';
import { badId, body, route } from '@/lib/http';

const Input = z.object({ note: z.string().trim().max(500).default('') });
/** Videóötlet kérése a Claude-tól (a futó, különben a következő hétre). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = Input.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json({ ok: true, id: await requestIdea(id, b.data.note, u) });
});
