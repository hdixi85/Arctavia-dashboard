import { z } from 'zod';
import { body, route } from '@/lib/http';
import { discardReport, listReports, requestReport } from '@/lib/monthly-report';

const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('proba'), month: z.string().regex(/^\d{4}-\d{2}$/) }),
  z.object({ action: z.literal('elvetes'), id: z.string().uuid() }),
]);

/** Havi elemzés (15. + 14.) – BIZALMAS, csak admin. A szöveget a chat írja; az app a tényeket számolja és ellenőrzi. */
export const GET = route(async () => Response.json({ reports: await listReports() }), { admin: true });

export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  try {
    if (b.data.action === 'proba') return Response.json({ ok: true, ...(await requestReport(b.data.month, 'demo', u.id)) });
    await discardReport(b.data.id, u.id);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 300) : 'Nem sikerült.' }, { status: 400 });
  }
}, { admin: true });
