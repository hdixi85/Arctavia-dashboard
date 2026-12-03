import { z } from 'zod';
import { approveContent } from '@/lib/marketing';
import { badId, body, route } from '@/lib/http';

const B = z.object({ version: z.number().int() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await approveContent(id, b.data.version, u.id);
  return Response.json({ ok: true });
});
