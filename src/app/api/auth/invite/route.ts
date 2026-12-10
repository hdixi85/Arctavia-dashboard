import { z } from 'zod';
import { headers } from 'next/headers';
import { startSession } from '@/lib/auth';
import { ConflictError } from '@/lib/errors';
import { acceptInvitation } from '@/lib/users';

const B = z.object({ token: z.string().max(100), password: z.string().max(200) });
/** Nyilvános (még nincs fiókja): meghívó elfogadása jelszóval → fiók + belépés. Kézi origin- és tartalomtípus-ellenőrzés. */
export async function POST(req: Request) {
  const h = await headers();
  const origin = req.headers.get('origin'); const host = h.get('x-forwarded-host') ?? h.get('host');
  if (origin && host && new URL(origin).host !== host) return Response.json({ error: 'Tiltott kérés.' }, { status: 403 });
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return Response.json({ error: 'JSON kérés szükséges.' }, { status: 415 });
  const b = B.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hiányos adatok.' }, { status: 400 });
  try {
    const userId = await acceptInvitation(b.data.token, b.data.password);
    await startSession(userId);
    return Response.json({ ok: true });
  } catch (e) {
    if ((e as Error).name === 'ConflictError') return Response.json({ error: (e as ConflictError).message }, { status: 400 });
    console.error(e); return Response.json({ error: 'Váratlan hiba.' }, { status: 500 });
  }
}
