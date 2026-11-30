import { z } from 'zod';
import { addNote } from '@/lib/projects';
import { badId, body, route } from '@/lib/http';
const B = z.object({ text: z.string().min(1).max(5000) });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen jegyzet.' }, { status: 400 });
  await addNote(id, b.data.text, u.id);
  return Response.json({ ok: true });
});
