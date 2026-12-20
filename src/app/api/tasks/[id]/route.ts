import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { deleteTask, KINDS, maskMailTask, PRIORITIES, STATUSES, taskById, taskEvents, updateTask } from '@/lib/tasks';
import { hasArea } from '@/lib/permissions';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const B = z.object({
  title: z.string().max(300).optional(), reason: z.string().max(2000).optional(), status: z.enum(STATUSES).optional(), blockedReason: z.string().max(500).nullable().optional(),
  ownerId: z.string().uuid().nullable().optional(), priority: z.enum(PRIORITIES).optional(), due: Day.nullable().optional(), kind: z.enum(KINDS).optional(),
  dependsOn: z.string().uuid().nullable().optional(), estHours: z.number().min(0).max(9999).nullable().optional(), actualHours: z.number().min(0).max(9999).nullable().optional(),
  note: z.string().max(1000).optional(), version: z.string().max(40).optional(), deleted: z.literal(true).optional(),
});
type Ctx = { params: Promise<{ id: string }> };

export const GET = route<Ctx>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen feladat.' }, { status: 404 });
  const t = await taskById(id);
  if (!t) return Response.json({ error: 'Nincs ilyen feladat.' }, { status: 404 });
  return Response.json({ task: maskMailTask(t, hasArea(u, 'levelek')), events: await taskEvents(id) });
});
export const PUT = route<Ctx>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hibás kérés.' }, { status: 400 });
  if (b.data.deleted) await deleteTask(id, u.id);
  else await updateTask(id, b.data, u.id);
  return Response.json({ task: await taskById(id) });
});
