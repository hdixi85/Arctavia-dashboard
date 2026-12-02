import { z } from 'zod';
import { updateContent } from '@/lib/marketing';
import { badId, body, route } from '@/lib/http';

const B = z.object({ expectedVersion: z.number().int(), content: z.record(z.string(), z.unknown()) });
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success || JSON.stringify(b.data.content).length > 20_000) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await updateContent(id, b.data.expectedVersion, b.data.content, u.id);
  return Response.json({ ok: true });
});
