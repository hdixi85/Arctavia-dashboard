import { z } from 'zod';
import { cardsWithoutMail, createProject, deskList, listProjects, withoutFinance, type ProjectFilter } from '@/lib/projects';
import { canSendMail, hasArea } from '@/lib/permissions';
import { ProjectInputSchema } from '@/lib/schemas';
import { body, route } from '@/lib/http';

const FILTERS: ProjectFilter[] = ['aktiv', 'nalunk', 'naluk', 'kulso', 'lejart', 'lezart', 'archivalt', 'kuka'];
export const GET = route(async (req, user) => {
  const u = new URL(req.url);
  const kind = u.searchParams.get('kind') === 'asztalon' ? 'asztalon' : 'futo';
  const f = (FILTERS as string[]).includes(u.searchParams.get('filter') ?? '') ? (u.searchParams.get('filter') as ProjectFilter) : 'aktiv';
  const desk = kind === 'asztalon' ? await deskList(f) : null;
  const items = cardsWithoutMail(desk ?? await listProjects('futo', f), hasArea(user, 'levelek'));
  return Response.json({ items: desk && !canSendMail(user) ? items.map(withoutFinance) : items });
});

const Create = z.object({ kind: z.enum(['futo', 'asztalon']), input: ProjectInputSchema, fromThreadId: z.string().uuid().optional() });
export const POST = route(async (req, u) => {
  const b = Create.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen adatok: ' + b.error.issues.map((i) => i.path.join('.')).join(', ') }, { status: 400 });
  const id = await createProject(b.data.kind, b.data.input, u.id, { fromThreadId: b.data.fromThreadId });
  return Response.json({ id });
});
