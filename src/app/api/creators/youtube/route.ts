import { z } from 'zod';
import { youtubeSearch } from '@/lib/creators';
import { youtubeKey } from '@/lib/creators/youtube';
import { body, route } from '@/lib/http';

/** YouTube-csatornák keresése kulcsszóra (hivatalos API, 100 kvótaegység / keresés). */
const B = z.object({ q: z.string().min(2).max(100) });
export const POST = route(async (req) => {
  if (!youtubeKey()) return Response.json({ error: 'A YouTube-keresés a YOUTUBE_API_KEY beállítása után működik (Render → Environment).' }, { status: 400 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Adj meg keresőszót.' }, { status: 400 });
  try { return Response.json({ ok: true, items: await youtubeSearch(b.data.q) }); }
  catch (e) { return Response.json({ error: (e as Error).message.slice(0, 200) }, { status: 502 }); }
});
