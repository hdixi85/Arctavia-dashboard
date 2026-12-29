import { z } from 'zod';
import { chatRunText, maybeStartChatRun } from '@/lib/chat-run';
import { assignSibling, requestMeeting } from '@/lib/desk-steps';
import { badId, body, route } from '@/lib/http';
import { isAdmin, isQaManager } from '@/lib/permissions';

const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('assign'), siblingId: z.string().uuid(), force: z.boolean().default(false) }),
  z.object({ action: z.literal('meeting'), note: z.string().max(1000).default(''), force: z.boolean().default(false) }),
]);
/** Az Asztalra vitt játék lépései: a másik játék tesztjének kiosztása (Admin / Csapattag), időpont-egyeztető levél kérése (csak Admin). Levelet nem küld. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (!isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.action === 'assign') return Response.json({ ok: true, ...(await assignSibling(id, b.data.siblingId, u, b.data.force)) });
  if (!isAdmin(u)) return Response.json({ error: 'Időpontot csak Admin kérhet a fejlesztőtől.' }, { status: 403 });
  const r = await requestMeeting(id, u, b.data), run = await maybeStartChatRun(u.id).catch(() => null);
  return Response.json({ ok: true, ...r, run: run ? chatRunText(run) : null });
});
