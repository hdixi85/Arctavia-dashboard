import { z } from 'zod';
import { markManualSent } from '@/lib/outreach';
import { badId, body, route } from '@/lib/http';

/** Nem e-mail csatorna: kézi küldés megjelölése (csak a jóváhagyott verzióra). */
const B = z.object({ version: z.number().int().optional() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse((await body(req)) ?? {});
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.version === undefined) return Response.json({ error: 'Hiányzó verzió.' }, { status: 400 });
  await markManualSent(id, b.data.version, u.id); return Response.json({ ok: true });
});
