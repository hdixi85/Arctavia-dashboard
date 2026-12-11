import { z } from 'zod';
import { body, route } from '@/lib/http';
import { addKeys, listKeys, revokeKey } from '@/lib/qa';

const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), gameId: z.string().uuid(), platform: z.enum(['steam', 'meta_quest', 'psvr2', 'egyeb']), build: z.string().max(120).default(''),
    expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), keys: z.string().max(30000) }),
  z.object({ action: z.literal('revoke'), keyId: z.string().uuid() }),
]);

/** Kulcstár – csak Admin. A teljes kulcs soha nem jön vissza (csak az utolsó 4 karakter). */
export const GET = route(async (req, u) => {
  const game = new URL(req.url).searchParams.get('game');
  return Response.json({ keys: await listKeys(u, game && /^[0-9a-f-]{36}$/i.test(game) ? game : null) }, { headers: { 'cache-control': 'no-store' } });
}, { admin: true });

export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  if (b.data.action === 'add') return Response.json({ ok: true, ...(await addKeys(b.data, u)) });
  await revokeKey(b.data.keyId, u);
  return Response.json({ ok: true });
}, { admin: true });
