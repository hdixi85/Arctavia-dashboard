import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { restoreTemplateVersion, templateVersions } from '@/lib/outreach';

/** Sablon korábbi verziói (V1.8 19.: verziózott sablonok). */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ items: await templateVersions(id) });
});
/** Régi verzió visszaállítása – új verzióként (semmi nem vész el). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = z.object({ version: z.number().int().min(1) }).safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await restoreTemplateVersion(id, b.data.version, u.id);
  return Response.json({ ok: true });
});
