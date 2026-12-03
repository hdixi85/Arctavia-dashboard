import { listTemplates, saveTemplate } from '@/lib/outreach';
import { body, route } from '@/lib/http';
import { TemplateInput as T } from '@/lib/outreach-template';

export const GET = route(async () => Response.json({ items: await listTemplates() }));
/** Új levélsablon. */
export const POST = route(async (req, u) => {
  const b = T.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Adj nevet és szöveget a sablonnak.' }, { status: 400 });
  return Response.json({ ok: true, id: await saveTemplate(b.data, u.id) });
});
