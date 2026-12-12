import { z } from 'zod';
import { approveAndSend } from '@/lib/send';
import { badId, body, route } from '@/lib/http';

const B = z.object({
  version: z.number().int().positive(), expectedLastMessageId: z.string().uuid(), idempotencyKey: z.string().min(8).max(100),
  mode: z.enum(['egyedi', 'lista']),
  optOutAck: z.array(z.string().max(320)).max(50).optional(),
});

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen tervezet.' }, { status: 404 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const r = await approveAndSend({ userId: u.id, draftId: id, version: b.data.version, expectedLastMessageId: b.data.expectedLastMessageId,
    idempotencyKey: b.data.idempotencyKey, mode: b.data.mode === 'egyedi' ? 'egyedi' : 'koteg', optOutAck: b.data.optOutAck });
  const status = r.status === 'elutasitva' ? (r.code === 'CONFIG' ? 412 : 409) : 200;
  return Response.json(r, { status });
});
