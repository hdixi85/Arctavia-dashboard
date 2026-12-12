import { z } from 'zod';
import { login } from '@/lib/auth';

const Body = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Add meg az e-mail-címet és a jelszót.' }, { status: 400 });
  const u = await login(parsed.data.email, parsed.data.password);
  if (!u) return Response.json({ error: 'Hibás belépési adatok, vagy túl sok próbálkozás.' }, { status: 401 });
  if ('needsMfa' in u) return Response.json({ ok: true, mfa: true });   // 2. lépés: a hitelesítő app kódja
  return Response.json({ ok: true, user: { name: u.name } });
}
