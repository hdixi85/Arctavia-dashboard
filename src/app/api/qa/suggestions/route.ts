import { z } from 'zod';
import { body, route } from '@/lib/http';
import { isQaManager } from '@/lib/permissions';
import { sendInstantly } from '@/lib/qa-instant';
import { assignSuggestion, dismissSuggestion, openSuggestions } from '@/lib/qa-auto';

/** „Tesztelésre javasolt” játékok (QA 2. rész) – Admin / Csapattag. */
export const GET = route(async (_req, u) => {
  if (!isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  return Response.json({ suggestions: await openSuggestions(u) });
});

const B = z.object({ action: z.enum(['assign', 'dismiss']), id: z.string().uuid(), testerId: z.string().uuid().nullable().optional() });
/** Egy kattintásos kiosztás (a javasolt vagy a kiválasztott tesztelőnek), ill. elvetés. */
export const POST = route(async (req, u) => {
  if (!isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  if (b.data.action === 'dismiss') { await dismissSuggestion(b.data.id, u); return Response.json({ ok: true }); }
  const a = await assignSuggestion(b.data.id, b.data.testerId ?? null, u);
  return Response.json({ ok: true, ...a, instant: await sendInstantly(a.id, u) });
});
