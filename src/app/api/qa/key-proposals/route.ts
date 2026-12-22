import { z } from 'zod';
import { body, route } from '@/lib/http';
import { isAdmin, isQaManager } from '@/lib/permissions';
import { approveKeyRelease } from '@/lib/qa';
import { openKeyProposals, stopKeyProposal } from '@/lib/qa-key-auto';

/** 12 órás kulcskiadási javaslatok: lista (Admin / Csapattag), „Kiadás most” (csak Admin), „Ne add ki” (Admin / Csapattag). */
export const GET = route(async (_req, u) => {
  if (!isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  return Response.json({ proposals: await openKeyProposals() }, { headers: { 'cache-control': 'no-store' } });
});
const B = z.object({ action: z.enum(['release', 'stop']), assignmentId: z.string().uuid() });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás kérés.' }, { status: 400 });
  if (!isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  if (b.data.action === 'release') {
    if (!isAdmin(u)) return Response.json({ error: 'A kulcs kiadását csak Admin indíthatja azonnal.' }, { status: 403 });
    return Response.json({ ok: true, ...(await approveKeyRelease(b.data.assignmentId, u)) });
  }
  await stopKeyProposal(b.data.assignmentId, u);
  return Response.json({ ok: true });
});
