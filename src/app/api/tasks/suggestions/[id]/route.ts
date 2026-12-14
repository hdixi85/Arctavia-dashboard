import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { acceptSuggestion, rejectSuggestion } from '@/lib/task-suggestions';

const B = z.object({ action: z.enum(['elfogad', 'elvet']), ownerId: z.string().uuid().nullable().optional() });
/** Feladat-javaslat elfogadása (feladat lesz belőle) vagy elvetése. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, ctx) => {
  const { id } = await ctx.params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen azonosító.' }, { status: 400 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Javaslatról Admin vagy Csapattag dönthet.' }, { status: 403 });
  if (b.data.action === 'elvet') { await rejectSuggestion(id, u.id); return Response.json({ ok: true }); }
  const todoId = await acceptSuggestion(id, u.id, b.data.ownerId);
  return Response.json({ ok: true, todoId });
});
