import { z } from 'zod';
import { audit } from '@/lib/audit';
import { markThreadRead, markThreadUnread } from '@/lib/inbox';
import { badId, body, route } from '@/lib/http';

/** Kézi olvasott / olvasatlan jelölés – itt és a Gmailben is. A megnyitás magában nem változtat rajta. */
const B = z.object({ unread: z.boolean().optional() });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse((await body(req)) ?? {});
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.unread) await markThreadUnread(id); else await markThreadRead(id);
  await audit({ userId: u.id, action: b.data.unread ? 'thread_marked_unread' : 'thread_marked_read', entityType: 'thread', entityId: id });
  return Response.json({ ok: true });
});
