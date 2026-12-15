import { z } from 'zod';
import { decideInboxSpam } from '@/lib/spam';
import { badId, body, route } from '@/lib/http';

/** Beérkezett levél spam-gyanúja (a Claude javasolta): ember dönt. Spam → elrejtve (a Gmailből semmi nem törlődik); sender = a feladó minden levele is. */
const B = z.object({ spam: z.boolean(), sender: z.boolean().default(false) });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await decideInboxSpam(id, b.data.spam, b.data.sender, u.id);
  return Response.json({ ok: true });
});
