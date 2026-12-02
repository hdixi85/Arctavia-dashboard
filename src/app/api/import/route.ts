import { z } from 'zod';
import { importStats, importStep, resumeImport, retryFailed, startImport } from '@/lib/history-import';
import { body, route } from '@/lib/http';
import { syncInbox } from '@/lib/inbox';

/** Import-állapot (csak admin). */
export const GET = route(async () => Response.json(await importStats()), { admin: true });

const B = z.object({ action: z.enum(['start', 'resume', 'retry', 'sync', 'step']) });
/** Indítás / folytatás / hibás elemek újra / azonnali szinkron (csak admin). Levelet nem küld. */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.action === 'start') await startImport(u.id);
  if (b.data.action === 'resume') await resumeImport(u.id);
  if (b.data.action === 'retry') return Response.json({ ok: true, retried: await retryFailed(u.id) });
  if (b.data.action === 'step') return Response.json({ ok: true, step: await importStep(25) });
  if (b.data.action === 'sync') return Response.json({ ok: true, sync: await syncInbox() });
  return Response.json({ ok: true });
}, { admin: true });
