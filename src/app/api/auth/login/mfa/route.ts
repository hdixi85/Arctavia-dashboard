import { cookies } from 'next/headers';
import { z } from 'zod';
import { audit } from '@/lib/audit';
import { MFA_COOKIE, startSession } from '@/lib/auth';
import { completeChallenge } from '@/lib/mfa';

const Body = z.object({ code: z.string().min(6).max(20) });

/** Belépés 2. lépése: a hitelesítő app 6 jegyű kódja vagy egy tartalékkód. 5 hibás próba után újra jelszó kell. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Add meg a 6 jegyű kódot (vagy egy tartalékkódot).' }, { status: 400 });
  const c = await cookies();
  const token = c.get(MFA_COOKIE)?.value;
  if (!token) return Response.json({ error: 'A belépés lejárt – add meg újra az e-mail-címet és a jelszót.', restart: true }, { status: 401 });
  const r = await completeChallenge(token, parsed.data.code);
  if ('error' in r) {
    if (r.restart) c.delete({ name: MFA_COOKIE, path: '/api/auth/login' });
    return Response.json({ error: r.error, restart: !!r.restart }, { status: 401 });
  }
  c.delete({ name: MFA_COOKIE, path: '/api/auth/login' });
  await startSession(r.userId);
  await audit({ userId: r.userId, action: 'login', entityType: 'user', entityId: r.userId, details: { mfa: r.method } });
  return Response.json({ ok: true, recoveryUsed: r.method === 'recovery' });
}
