import { z } from 'zod';
import { body, route } from '@/lib/http';
import { isQaManager } from '@/lib/permissions';
import { sendInstantly } from '@/lib/qa-instant';
import { assignSuggestion, dismissSuggestion, moveSuggestion, openSuggestions, resetQueue, suggestionWarnings } from '@/lib/qa-auto';

/** „Tesztelésre javasolt” játékok (QA 2. rész) – Admin / Csapattag. */
export const GET = route(async (_req, u) => {
  if (!isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  return Response.json({ suggestions: await openSuggestions(u) });
});

const B = z.object({ action: z.enum(['assign', 'dismiss', 'elso', 'fel', 'le']), id: z.string().uuid(), testerId: z.string().uuid().nullable().optional(), force: z.boolean().default(false) })
  .or(z.object({ action: z.literal('reset') }));
/** Egy kattintásos kiosztás (a javasolt vagy a kiválasztott tesztelőnek), elvetés, átrendezés, alapsorrend. */
export const POST = route(async (req, u) => {
  if (!isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  if (b.data.action === 'reset') { await resetQueue(u); return Response.json({ ok: true }); }
  if (b.data.action === 'elso' || b.data.action === 'fel' || b.data.action === 'le') { await moveSuggestion(b.data.id, b.data.action, u); return Response.json({ ok: true }); }
  if (b.data.action === 'dismiss') { await dismissSuggestion(b.data.id, u); return Response.json({ ok: true }); }
  if (!b.data.force) { const warnings = await suggestionWarnings(b.data.id, b.data.testerId ?? null); if (warnings.length) return Response.json({ warnings }); }
  const a = await assignSuggestion(b.data.id, b.data.testerId ?? null, u);
  return Response.json({ ok: true, ...a, instant: await sendInstantly(a.id, u) });
});
