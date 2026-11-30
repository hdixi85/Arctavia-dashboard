import { addTodo } from '@/lib/projects';
import { TodoSchema } from '@/lib/schemas';
import { body, route } from '@/lib/http';
export const POST = route(async (req, u) => {
  const b = TodoSchema.safeParse(await body(req));
  if (!b.success || (b.data.dueAt && isNaN(Date.parse(b.data.dueAt)))) return Response.json({ error: 'Érvénytelen teendő.' }, { status: 400 });
  return Response.json({ id: await addTodo(b.data, u.id) });
});
