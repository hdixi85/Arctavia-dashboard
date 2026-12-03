import { buildBriefing } from '@/lib/briefing';
import { route } from '@/lib/http';

export const maxDuration = 300;
/** „Van új?”: szinkron + összefoglaló az új, válaszra váró levelekről (erősebb modell; ugyanarra a levélre nem fut újra). Nem küld semmit. */
export const POST = route(async (_req, u) => {
  try { return Response.json({ ok: true, ...(await buildBriefing(u.id)) }); }
  catch (e) { return Response.json({ error: 'Az összefoglaló most nem készült el: ' + (e as Error).message.slice(0, 200) }, { status: 502 }); }
});
