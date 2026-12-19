import { z } from 'zod';
import { mergeCreators } from '@/lib/creators/merge';
import { badId, body, route } from '@/lib/http';

/** Creator kézi összevonása (V1.8 11.): az URL-beli creator marad, az `otherId` beleolvad. Nem vonható vissza → csak Admin / Csapattag, indokkal. */
const B = z.object({ otherId: z.string(), reason: z.string().max(300) });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Összevonni csak Admin vagy Csapattag tud.' }, { status: 403 });
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success || badId(b.data.otherId)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json(await mergeCreators(id, b.data.otherId, b.data.reason, u.id));
});
