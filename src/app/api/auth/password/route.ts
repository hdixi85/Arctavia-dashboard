import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { audit } from '@/lib/audit';
import { hashPassword } from '@/lib/auth';
import { q, q1 } from '@/lib/db';
import { body, route } from '@/lib/http';

const B = z.object({ current: z.string().min(1).max(200), next: z.string().min(10).max(200) });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Az új jelszó legalább 10 karakter legyen.' }, { status: 400 });
  const row = await q1<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [u.id]);
  if (!row || !(await bcrypt.compare(b.data.current, row.password_hash))) return Response.json({ error: 'A jelenlegi jelszó nem megfelelő.' }, { status: 400 });
  await q('UPDATE users SET password_hash = $2 WHERE id = $1', [u.id, await hashPassword(b.data.next)]);
  await audit({ userId: u.id, action: 'password_changed', entityType: 'user', entityId: u.id });
  return Response.json({ ok: true });
});
