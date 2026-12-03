import { z } from 'zod';
import { unqueueOutreach } from '@/lib/outreach';
import { badId, body, route } from '@/lib/http';

/** Sorból kivétel (ami még nem ment el). */
const B = z.object({ version: z.number().int().optional() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse((await body(req)) ?? {});
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await unqueueOutreach(id, u.id); return Response.json({ ok: true });
});
