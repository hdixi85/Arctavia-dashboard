import { z } from 'zod';
import { addUser, listUsers, resetUserPassword, setUserActive } from '@/lib/users';
import { body, route } from '@/lib/http';

const B = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add'), email: z.string().max(200), name: z.string().max(100), role: z.enum(['admin', 'member']) }),
  z.object({ type: z.literal('active'), id: z.string().uuid(), active: z.boolean() }),
  z.object({ type: z.literal('reset'), id: z.string().uuid() }),
]);
export const GET = route(async () => Response.json({ items: await listUsers() }), { admin: true });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const d = b.data;
  if (d.type === 'add') return Response.json(await addUser(d, u.id));
  if (d.type === 'active') { await setUserActive(d.id, d.active, u.id); return Response.json({ ok: true }); }
  return Response.json({ tempPassword: await resetUserPassword(d.id, u.id) });
}, { admin: true });
