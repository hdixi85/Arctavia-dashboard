import { deleteTemplate, saveTemplate } from '@/lib/outreach';
import { badId, body, route } from '@/lib/http';
import { TemplateInput as T } from '@/lib/outreach-template';

export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = T.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Adj nevet és szöveget a sablonnak.' }, { status: 400 });
  return Response.json({ ok: true, id: await saveTemplate({ ...b.data, id }, u.id) });
});
export const DELETE = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await deleteTemplate(id, u.id);
  return Response.json({ ok: true });
});
