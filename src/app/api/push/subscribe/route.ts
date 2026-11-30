import { z } from 'zod';
import { q } from '@/lib/db';
import { vapidKeys } from '@/lib/push';
import { body, route } from '@/lib/http';
export const GET = route(async () => { const k = await vapidKeys(); return Response.json({ configured: !!k, publicKey: k?.publicKey ?? null }); });
const B = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }), remove: z.boolean().optional() });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen feliratkozás.' }, { status: 400 });
  if (b.data.remove) await q('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [b.data.endpoint, u.id]);
  else await q(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) VALUES ($1,$2,$3,$4,$5)
                ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, last_error = NULL`,
    [u.id, b.data.endpoint, b.data.keys.p256dh, b.data.keys.auth, (req.headers.get('user-agent') ?? '').slice(0, 200)]);
  return Response.json({ ok: true });
});
