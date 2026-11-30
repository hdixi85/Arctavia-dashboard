import { z } from 'zod';
import { headers } from 'next/headers';
import { ConflictError } from '@/lib/errors';
import { firstAdmin } from '@/lib/users';

const B = z.object({ code: z.string().max(200), email: z.string().max(200), name: z.string().max(100), password: z.string().max(200) });
/** Nyilvános (még nincs felhasználó), ezért kézi origin- és tartalomtípus-ellenőrzés. */
export async function POST(req: Request) {
  const h = await headers();
  const origin = req.headers.get('origin'); const host = h.get('x-forwarded-host') ?? h.get('host');
  if (origin && host && new URL(origin).host !== host) return Response.json({ error: 'Tiltott kérés.' }, { status: 403 });
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return Response.json({ error: 'JSON kérés szükséges.' }, { status: 415 });
  const b = B.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hiányos adatok.' }, { status: 400 });
  try { await firstAdmin(b.data); return Response.json({ ok: true }); }
  catch (e) {
    if ((e as Error).name === 'ConflictError') return Response.json({ error: (e as ConflictError).message }, { status: 400 });
    console.error(e); return Response.json({ error: 'Váratlan hiba.' }, { status: 500 });
  }
}
