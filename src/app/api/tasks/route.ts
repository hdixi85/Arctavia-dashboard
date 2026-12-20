import { z } from 'zod';
import { body, route } from '@/lib/http';
import { createTask, KINDS, listTasks, maskMailTask, PRIORITIES, VIEWS, type TaskView } from '@/lib/tasks';
import { hasArea } from '@/lib/permissions';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const B = z.object({
  title: z.string().min(1).max(300), reason: z.string().max(2000).optional(), kind: z.enum(KINDS).optional(), priority: z.enum(PRIORITIES).optional(),
  ownerId: z.string().uuid().nullable().optional(), due: Day.nullable().optional(), projectId: z.string().uuid().nullable().optional(),
  estHours: z.number().min(0).max(9999).nullable().optional(),
});

/** 16.1 Közös feladatkezelő. GET ?nezet=nekem|csapat|elakadt; POST: új feladat. */
export const GET = route(async (req, u) => {
  const v = new URL(req.url).searchParams.get('nezet');
  const view: TaskView = (VIEWS as readonly string[]).includes(v ?? '') ? (v as TaskView) : 'nekem';
  const mail = hasArea(u, 'levelek');
  return Response.json({ items: (await listTasks(view, u.id)).map((t) => maskMailTask(t, mail)) });
});
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  const id = await createTask({ ...b.data, source: 'kezi' }, u.id);
  return Response.json({ id });
});
