import { z } from 'zod';
import { mergeGames, rejectMerge } from '@/lib/games';
import { body, route, UUID } from '@/lib/http';
import { canSendMail } from '@/lib/permissions';

/** Összevonási javaslat: összevonás (a „keep” adatlap marad) vagy elutasítás. Csak a felhasználó dönt. */
const B = z.union([z.object({ action: z.literal('merge'), keep: z.string().regex(UUID), drop: z.string().regex(UUID) }), z.object({ action: z.literal('reject'), id: z.string().regex(UUID) })]);
export const POST = route(async (req, u) => {
  if (!canSendMail(u)) return Response.json({ error: 'Játékokat összevonni csak Admin vagy Csapattag tud (nem vonható vissza).' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.action === 'merge') await mergeGames(b.data.keep, b.data.drop, u.id); else await rejectMerge(b.data.id, u.id);
  return Response.json({ ok: true });
});
