import { z } from 'zod';
import { body, route } from '@/lib/http';
import { setPeerExclusion } from '@/lib/ps-peers';
import { rescore } from '@/lib/publisher-score';

const B = z.object({ threadId: z.string().uuid().nullish(), gameId: z.string().uuid().nullish(), store: z.enum(['steam', 'quest']), id: z.string().regex(/^\d{1,20}$/), name: z.string().max(200).default(''), exclude: z.boolean() })
  .refine((x) => !!x.threadId !== !!x.gameId);
/** „Nem hasonló” / „Mégis hasonló” – Admin és Csapattag. A pont azonnal újraszámolódik; ha nincs már 3 játék, a Claude a következő futáskor keres másikat. */
export const POST = route(async (req, u) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const r = await setPeerExclusion(b.data, u);
  for (const t of r.threads) await rescore(t, { source: 'app', userId: u.id, reason: 'Újraszámolva: változtak a hasonló játékok.' });
  return Response.json({ ok: true });
});
