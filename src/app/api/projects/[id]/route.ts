import { getProject, updateProject, withoutFinance, withoutMail } from '@/lib/projects';
import { canSendMail, hasArea } from '@/lib/permissions';
import { ProjectInputSchema } from '@/lib/schemas';
import { badId, body, route } from '@/lib/http';

type Ctx = { params: Promise<{ id: string }> };
export const GET = route<Ctx>(async (_r, u, { params }) => {
  const { id } = await params;
  const p = badId(id) ? null : await getProject(id);
  if (!p) return Response.json({ error: 'Nincs ilyen projekt.' }, { status: 404 });
  const p1 = hasArea(u, 'levelek') ? p : withoutMail(p);
  return Response.json(canSendMail(u) ? p1 : withoutFinance(p1));   // levél-jog nélkül levéltartalom nélkül (2026-12-17)
});
export const PUT = route<Ctx>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen projekt.' }, { status: 404 });
  const b = ProjectInputSchema.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen adatok: ' + b.error.issues.map((i) => i.path.join('.')).join(', ') }, { status: 400 });
  await updateProject(id, b.data, u.id);
  return Response.json({ ok: true });
});
